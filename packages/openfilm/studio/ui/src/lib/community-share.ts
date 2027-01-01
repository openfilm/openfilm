/**
 * Sharing the person's own media with the Community (studio/server/community-share.mjs): their name and page there,
 * a library file as it would be shared, sharing itself (in the background, with how far it is), and what they shared
 * with how each review went. Also what was asked to be shared from a menu, until the Community window's Publish page
 * takes it up.
 */
import React from 'react';
import { openPlugins } from './plugins-window.ts';
import { SourceError } from './project-sources.ts';
import { requireAccount } from './sign-in-gate.ts';
import { byOwner } from './community-feed.ts';
import type { SubjectType } from './subject-types';

/** A person's page in the Community; `id` is their account's UID (a number anyone may see, never changed). */
/**
 * A maker's page in the Community: who they are there is `@name`; `id`, the account's number inside
 * OpenFilm, is never shown. What it says, as they wrote it, and how many follow them and they follow.
 */
export interface CommunityProfile {
  name: string; displayName: string; bio: string; avatar: string | null; since: string;
  pronouns?: string; headline?: string; location?: string; links?: string[]; followers?: number; following?: number;
  /** the background at the top of their page, one OpenFilm draws, by name (lib/profile-backgrounds; none: the one their name picks) */
  banner?: string;
  /** the names they had before, the newest first: what they shared under one is still listed under it (lib/community-profiles namesOf) */
  formerNames?: string[];
}
/** Someone in a list of followers or of those followed: who they are in a line; whether the person follows them; the person themselves. */
export interface CommunityPerson { name: string; displayName: string; avatar: string | null; headline: string | null; following?: boolean; self?: true }
/** What a page says that its owner writes (`PUT community/profile`): '' clears one. */
export interface CommunityProfileWords { name?: string; displayName?: string; avatar?: string; bio?: string; pronouns?: string; headline?: string; location?: string; links?: string[]; banner?: string }
export type ShareProblem = 'not-media' | 'nested' | 'format' | 'too-big' | 'too-long' | 'codec' | 'too-large' | 'no-film' | 'outside' | 'no-look';
/** A library file as it would be shared; `problem`: why the Community would not take it as it is. */
/** `part`: the folder it is in, inside a pack of one's own shared whole: a part of the pack (a tab over what it holds) */
export interface Shareable { path: string; media: 'video' | 'image' | 'audio' | null; ext: string; bytes: number; mtimeMs?: number; durationMs: number; name: string; title: string; problem?: ShareProblem; part?: string;
  /** the name it went out under before (kept beside it): shared again under it, its next version */
  shared?: string }
export type ShareSource = { kind: 'own' } | { kind: 'ai'; tool: string } | { kind: 'cc0'; url: string };
export interface ShareRequest {
  language: string;
  agreed: true;
  /** Record a new version only for a whole folder, never for an ad hoc selection. */
  folder?: string | null;
  items: { path: string; name: string; title: string; about: string; tags: string[]; source: ShareSource; part?: string; bytes?: number; mtimeMs?: number; /** a style for words that has no file: its values */ vars?: Record<string, string> }[];
  /** `cover`: one of its items' paths, the picture its cover is drawn from (none: its first picture or video) */
  pack?: { name: string; title: string; about: string; cover?: string };
  /** what changed, when it is shared again */
  notes?: string;
  /** Media can mix photos, video and audio. The other kinds use their own publishing rules. */
  category?: string;
  /** its licence: CC0 when not said, or CC BY 4.0 (a film using it credits its maker; not for a CC0 work from elsewhere) */
  license?: 'CC0-1.0' | 'CC-BY-4.0';
}
export type SubmissionState = 'uploading' | 'reviewing' | 'approved' | 'declined' | 'rejected' | 'failed' | 'withdrawing' | 'withdrawn';
export interface Submission {
  id: string; state: SubmissionState; title: string;
  by?: string; category?: string; subjectKind?: SubjectType | 'brand';
  mediaKinds?: ('image' | 'video' | 'audio')[];
  /** its first item (the list asks for no more), and how many it holds */
  items: { id: string; title: string; version: number }[]; itemCount?: number;
  pack?: { id: string; title: string }; film?: { id: string; title: string; version: number }; review?: string; note?: string; createdAt: string; updatedAt: string;
  code?: { id: string; kind: 'skill' | 'workbench' | 'connector'; title: string; version: number }; tutorial?: { id: string; title: string; version: number };
}
/**
 * A part of a project as a shared film, by its name: what the film library calls its own (its edit, always; the rest
 * of its media), or a plugin's that keeps something of the project (by the plugin's name: the canvas's boards and the
 * files only they show), each chosen or not.
 */
export type FilmPart = string;
export type FilmProblem = 'no-film' | 'no-length' | 'too-big' | 'too-many' | 'secret' | 'left-empty' | 'left-name' | 'left-too-big' | 'unreadable' | 'render-name' | 'remix-missing' | 'remix-outside' | 'remix-page';
export type { WebLibrary } from './web-libraries';
type Held = { files: number; bytes: number };
/** A project as a film to share: what each part holds (null: nothing), what a shared film may be, and what stands in the way. */
export interface FilmShareable {
  /** Files whose local references will be rewritten in the private publication copy. */
  repairs?: number;
  title: string; duration?: number;
  /** each part that holds something, in its order; one that always goes (the film itself) says so */
  parts: ({ id: FilmPart; always?: boolean } & Held)[];
  limits: { files: number; bytes: number; fileBytes: number; renderBytes?: number };
  /** what cannot go, why, and the part it would have gone in (one the film plays: a problem, the film is not shared) */
  left: { path: string; why: 'empty' | 'name' | 'too-big'; part: FilmPart }[];
  /**
   * its render beside film.html (the film its Community page plays): when it was made, and whether the film changed
   * since; `captions`, the caption tracks the film shows, when it was made here without them (they go beside it, and
   * its page draws them)
   */
  render: { name: string; bytes: number; at: string; stale: boolean } | null;
  /** videos of it exported before that can be its render, newest first: each with whether the film changed after it began */
  exported?: { id: string; name: string; bytes: number; at: string; stale: boolean }[];
  /**
   * the film of the Community it was shared as (kept in the project, for it alone: a copy of it is not that film), whose
   * and when; `changed`, whether what the film plays changed after that. Shared again, that film's next version
   */
  shared: { name: string; owner?: string; at?: string; changed: boolean } | null;
  /** its chapters as its timeline gives them (its named markers, or its picture track's clips), known once its length is */
  chapters?: { title: string; from: number; to: number }[];
  /** what its subtitles say, the first few thousand characters (none: it has none), for Publish to tell their language */
  subtitles?: string;
  /**
   * whether it opens for one who makes it their own (plugins/film/server/remix-check.mjs): looked at as Publish opens,
   * `checking` until then; then what it loads from other sites (`network`), said to whoever makes it their own
   */
  check?: { state: 'checking' } | { state: 'done'; network: import('./web-libraries').WebLibrary[] };
  /** `detail`: what is wrong, as Studio says it (`unreadable`: the first problem in film.html, with its line; `remix-missing`: the page that asks for `file`) */
  problem?: FilmProblem; file?: string; detail?: string;
}
export interface FilmRequest {
  /** Only the finished playback and poster. In this mode parts must be empty. */
  videoOnly?: true;
  language: string; agreed: true; name: string; title: string; about: string; category?: string; parts: FilmPart[]; notes?: string;
  /** its chapters as the person left them (none: an empty list); what to find it by; what is spoken in it (`none`: no words) */
  chapters?: { title: string; from: number; to: number }[]; tags?: string[]; spoken?: string;
  /** the models it was made with (lib/film-models): at most 8, each a line of at most 40 characters */
  models?: string[];
  /** where else it can be watched (lib/film-elsewhere): at most 8 https addresses, each at most 500 characters; empty: nowhere any more */
  elsewhere?: string[];
  /** its render made first, within the share, when it has none that is current (the person need not wait for it) */
  makeRender?: boolean;
  /** a picture put in place of its poster as it was edited: a JPEG, base64 (none: the project's cover) */
  poster?: string;
}
/**
 * A listed film changed in what is written of it alone, with no project (the film library's `community/edit`): its
 * files, its render and what it is played from stay as listed, its poster too unless `poster` gives a new one.
 */
export type FilmWordsRequest = Omit<FilmRequest, 'parts' | 'makeRender' | 'videoOnly'>;
/**
 * How far a share is (Studio's community-share.mjs ShareJob): preparing (`doing`: making a film's render, `rendering`
 * 0 to 1; reading its files, `read` of `files`; cutting a film's render for streaming, `encoding` 0 to 1; asking the
 * service which files it lacks), uploading (`sent` of `total` bytes), handing over, done, failed, or cancelled by the
 * person. `kind` and `title`: what is shared; `began`, `ended`: when (ms).
 */
export interface ShareJob {
  reconnecting?: boolean;
  state: 'preparing' | 'uploading' | 'handing' | 'done' | 'failed' | 'cancelled'; sent: number; total: number; submission?: Submission; error?: string; code?: string; item?: string; detail?: string;
  kind?: ShareKind; title?: string; doing?: 'rendering' | 'checking' | 'shrinking' | 'reading' | 'encoding' | 'asking'; rendering?: number; shrinking?: number; read?: number; files?: number; encoding?: number; began?: number; ended?: number;
}
export type ShareKind = 'pack' | 'code' | 'tutorial' | 'film';

async function call<T>(path: string, method = 'GET', json?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/${path}`, { method, signal: signal ?? null, ...(json === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }) });
  const body = await res.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (!res.ok) throw new SourceError(String(body.error ?? `Studio answered ${res.status}`), res.status, typeof body.code === 'string' ? body.code : null);
  return body as T;
}

/* the person's own profile as it is now, saved here: told to whoever shows who they are (lib/community-profiles) */
const tellOwn = (profile: CommunityProfile): CommunityProfile => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('openfilm:own-profile', { detail: profile }));
  return profile;
};

export const shareApi = {
  profile: () => call<{ signedIn: boolean; profile: CommunityProfile | null; suggested?: string }>('community/profile'),
  saveProfile: (body: CommunityProfileWords) => call<{ profile: CommunityProfile }>('community/profile', 'PUT', body).then((r) => { tellOwn(r.profile); return r; }),
  /** whether the person follows them (`on` null), or follow them / stop: how many follow them, after */
  follow: (name: string, on: boolean | null = null) => call<{ signedIn: boolean; following?: boolean; followers?: number }>(`community/follows/${encodeURIComponent(name)}`, on === null ? 'GET' : on ? 'PUT' : 'DELETE'),
  /** Who follows someone (`followers`) or whom they follow (`following`), 50 at a time from `before`; signed in, whether the person follows each. */
  people: (name: string, which: 'followers' | 'following', before?: string | null) =>
    call<{ people: CommunityPerson[]; next: string | null; signedIn: boolean; unnamed?: number }>(`community/profiles/${encodeURIComponent(name)}/${which}${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  /** Several people's pages at once (`names`: at most 100), by name lowercased: null for one with no account, or not
   *  reached now; none when Studio could not be asked */
  authors: (names: string[]) => call<{ profiles: Record<string, CommunityProfile | null>; unreached?: string[] }>(`community/profiles?names=${names.map(encodeURIComponent).join(',')}`)
    .then((r) => r.profiles, (): Record<string, CommunityProfile | null> => ({})),
  /** Anyone's page, or null when no account has that name (a GitHub author's has none). */
  author: (name: string) => call<{ profile: CommunityProfile | null }>(`community/profiles/${encodeURIComponent(name)}`).then((r) => r.profile, () => null),
  /** anyone's page, and whether OpenFilm's service was reached (`unreached`: not known now, which is not a name with no account) */
  authorRead: (name: string) => {
    /* their films and posts past what the Community's index carries, read beside (lib/community-feed) */
    void byOwner('films', name);
    void byOwner('posts', name);
    return call<{ profile: CommunityProfile | null; unreached?: true }>(`community/profiles/${encodeURIComponent(name)}`)
      .catch((): { profile: CommunityProfile | null; unreached?: true } => ({ profile: null, unreached: true }));
  },
  /** what would go, and for a folder shared before, the pack's name it went out under (`pack`) */
  check: (paths: string[], category?: string) => call<{ items: Shareable[]; folder?: string; pack?: string; overflow?: boolean }>('community/share/check', 'POST', { paths, ...(category ? { category } : {}) }),
  /** the kinds the Community takes now, as its service says */
  takes: () => call<{ takes: string[] }>('community/share/kinds').then((r) => r.takes),
  share: (request: ShareRequest) => call<{ job: string }>('community/share', 'POST', request),
  job: (id: string) => call<ShareJob>(`community/share/${encodeURIComponent(id)}`, 'GET', undefined, AbortSignal.timeout(10_000)),
  /** every share Studio knows, newest first: on its way, failed until put away, done in the last two minutes */
  jobs: () => call<{ shares: Array<ShareJob & { id: string }> }>('community/share', 'GET', undefined, AbortSignal.timeout(10_000)).then((r) => r.shares),
  /** one that failed begun again as it was asked: only what the service still lacks is sent */
  again: (id: string) => call<{ job: string }>(`community/share/${encodeURIComponent(id)}/again`, 'POST'),
  /** one that ended put out of the list (its card closed) */
  putAway: (id: string) => call<ShareJob & { id: string }>(`community/share/${encodeURIComponent(id)}`, 'DELETE'),
  /** one on its way stopped, and what the service was told of it taken back; refused (409) once it is being handed over */
  cancel: (id: string) => call<ShareJob & { id: string }>(`community/share/${encodeURIComponent(id)}/cancel`, 'POST'),
  /** One of the person's own skills shared: its folder uploaded, or read from a public GitHub repository. */
  shareSkill: (uid: string, request: CodeShareRequest) => call<{ job: string }>(`skills/${encodeURIComponent(uid)}/share`, 'POST', request),
  /** A skill, workbench or connector shared from a public GitHub repository, with none of it here. */
  shareCode: (request: CodeShareRequest & { name: string }) => call<{ job: string }>('community/code', 'POST', request),
  submissions: () => call<{ signedIn: boolean; submissions: Submission[] }>('community/submissions'),
  /** Take back one of them: in review, it is no longer reviewed; listed, it is no longer listed. */
  withdraw: (id: string) => call<{ submission: Submission }>(`community/submissions/${encodeURIComponent(id)}/withdraw`, 'POST'),
  /** Delete for good the work one of them is of: every version, in any state, with its likes, comments and saves. */
  deleteWork: (id: string) => call<{ deleted: { submissions: number; entries: string[] } }>(`community/submissions/${encodeURIComponent(id)}`, 'DELETE'),
};

export { namesFor, slugOf, wordsOf } from './community-share-names.ts';

/** A skill, workbench or connector to share: its words, and where its files come from. */
export interface CodeShareRequest {
  language: string; agreed: true; kind: 'skill' | 'workbench' | 'connector'; title: string; about: string;
  from: { kind: 'upload' } | { kind: 'github'; repo: string; path: string; ref?: string };
  /** what changed: asked from its second version on */
  notes?: string;
  /** the oldest OpenFilm it works in, as 0.5.0 */
  minOpenFilm?: string;
}

/** The kinds of work the Community's Publish offers (`tutorial`: a film's notes, 作品说明). */
export type PublishKind = 'pack' | 'film' | 'tutorial' | 'code';
/**
 * What was asked to be published: files of the library, a project as a film, a film's notes (a draft to start from:
 * their next version), or a kind of work with what of it still to choose (`pick`: the Publish menu's).
 */
export type AskedShare = { paths: string[] } | { tutorial: import('./community-tutorials').TutorialDraft | null } | { pick: Exclude<PublishKind, 'tutorial'>; /** a plugin or a skill (code); an asset's sort (pack) */ sort?: string; /** a film's: of the activity it is for */ tag?: string };

/* taken up by the Publish page */
let asked: AskedShare | null = null;
const listeners = new Set<() => void>();
const tell = () => { for (const fn of listeners) fn(); };

/* Publishing is done with the person's account: no one signed in, the sign-in window asks first, and once they are
   what they asked carries on (lib/sign-in-gate). */

/** Share these library files (or the files of this folder): opens the Community window's Publish page on them. */
export function askShare(paths: string[], sub: string | null = null) {
  if (!requireAccount('publish', () => askShare(paths, sub))) return;
  if (!paths.length) return;
  /* a pack (a folder of one's own) or files of the library: published on a page of its own (library/PackPublishPage) */
  openPlugins({ line: packPublishLine(paths), sub });
}

/** The Community's place a pack is published on (library/PackPublishPage): the library's paths it shares, said in it. */
export const packPublishLine = (paths: readonly string[]) => `pack-publish:${encodeURIComponent(JSON.stringify(paths))}`;
/** The paths a pack's publish place shares (null: not one). */
export function packPublishPaths(line: string): string[] | null {
  if (!line.startsWith('pack-publish:')) return null;
  try {
    const paths = JSON.parse(decodeURIComponent(line.slice('pack-publish:'.length))) as unknown;
    return Array.isArray(paths) && paths.length && paths.every((p) => typeof p === 'string') ? paths as string[] : null;
  } catch { return null; }
}

/** Share this project as a film: its own Publish page in the Community window (library/FilmPublishPage). */
export function askShareFilm(projectId: string, tag?: string) {
  if (!requireAccount('publish', () => askShareFilm(projectId, tag))) return;
  openPlugins({ line: `film-publish:${projectId}`, ...(tag ? { sub: `${ENTRY_TAG}${tag}` } : {}) });
}
/** What a film published for an activity comes to its page with: the activity's tag. */
export const ENTRY_TAG = 'tag:';
/** Take part in an activity (library/ActivityPage): the project chosen, then its publish page with the activity's tag on it. */
export function askEntry(tag: string) {
  if (!requireAccount('publish', () => askEntry(tag))) return;
  asked = { pick: 'film', tag };
  tell();
  openPlugins({ line: 'publish' });
}

/**
 * Edit one of the person's films (作品管理's 编辑): the same page, its words as the Community has them now and its video
 * kept as listed until a project here is picked to replace it (`film-publish:@<owner>/<name>`; a project's id never
 * begins with @).
 */
export function askEditFilm(owner: string, name: string) {
  if (!requireAccount('publish', () => askEditFilm(owner, name))) return;
  openPlugins({ line: `film-publish:@${owner}/${name}` });
}
/** The film a publish place edits (`film-publish:@<owner>/<name>`), or null when it shares a project (`film-publish:<id>`). */
export function editedFilm(line: string): { owner: string; name: string } | null {
  const m = /^film-publish:@([^/]+)\/([^/]+)$/.exec(line);
  return m ? { owner: m[1]!, name: m[2]! } : null;
}

/** Write a film's notes (from a draft: ones listed, their next version): opens the Community window's Publish page on them. */
export function askShareTutorial(start: import('./community-tutorials').TutorialDraft | null = null) {
  if (!requireAccount('publish', () => askShareTutorial(start))) return;
  asked = { tutorial: start };
  tell();
  openPlugins({ line: 'publish' });
}

/**
 * The next version of one of the person's listed articles: one written in the article editor opens there again, on its
 * own page (`write:<owner>/<name>`, library/ArticleWritePage), as it was written; a film's notes (or one written before
 * the editor) in their own form, made a draft again. The form asked for a film an article does not have, so its
 * Share never lit (a person's report, 2026-11-29).
 */
export async function shareTutorialAgain(owner: string, name: string) {
  const { tutorialsApi, tutorialAgain } = await import('./community-tutorials');
  const read = await tutorialsApi.read(owner, name);
  if (read.doc && !read.film) {
    if (!requireAccount('publish', () => { void shareTutorialAgain(owner, name); })) return;
    openPlugins({ line: `write:${owner}/${name}` });
    return;
  }
  askShareTutorial(await tutorialAgain(owner, name));
}

/** What was asked to be shared, and the way to let go of it (shared, or given up). */
export function useAskedShare(): [AskedShare | null, () => void] {
  const paths = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => asked, () => asked);
  return [paths, React.useCallback(() => { asked = null; tell(); }, [])];
}

/** A name in the Community as it is typed: lowercase (any case is the same name), a space or dash typed as the underscore that joins words. */
export const nameTyped = (typed: string): string => typed.toLowerCase().replace(/[\s-]/g, '_');

/**
 * One of the person's works, as studio/server/community-share.mjs myWorks groups their submissions: the thing it is
 * (`key`), its id in the Community once listed (`entry`), how it stands (`changes`: declined or failed, to change and
 * share again; `interrupted`: its upload stopped, and nothing sends it any more), a newer version's state while one is
 * listed (`pending`), why it needs changes, its versions.
 */
export interface Work {
  key: string; entry: string | null; kind: 'pack' | 'media' | 'film' | 'tutorial' | 'skill' | 'workbench' | 'connector';
  /** Category of the first asset, or 'subject' for a subject's pack. Absent in older cached results. */
  category?: string; by?: string; subjectKind?: SubjectType | 'brand';
  mediaKinds?: ('image' | 'video' | 'audio')[];
  title: string; state: 'listed' | 'reviewing' | 'changes' | 'rejected' | 'withdrawn' | 'uploading' | 'interrupted'; pending: 'reviewing' | 'changes' | 'rejected' | 'uploading' | 'interrupted' | null;
  note: string | null; version: number; at: string; likes: number; comments: number; items: number; latest: string;
  versions: Array<{ id: string; version: number; state: SubmissionState; note?: string; at: string }>;
}

/* any picture given as the account's (made square): → the profile as it is now */
async function givePicture(file: Blob): Promise<CommunityProfile> {
  const res = await fetch('/api/community/profile/avatar', { method: 'PUT', body: file, headers: { 'content-type': 'application/octet-stream' } });
  const body = await res.json().catch(() => ({})) as { profile?: CommunityProfile; error?: string; code?: string };
  if (!res.ok || !body.profile) throw new SourceError(String(body.error ?? `Studio answered ${res.status}`), res.status, typeof body.code === 'string' ? body.code : null);
  return body.profile;
}

export const worksApi = {
  mine: () => call<{ signedIn: boolean; works: Work[] }>('community/mine'),
  /** any picture, made the account's (square, small): → the profile as it is now */
  setAvatar: (file: Blob) => givePicture(file).then(tellOwn),
  removeAvatar: () => call<{ profile: CommunityProfile }>('community/profile/avatar', 'DELETE').then((r) => tellOwn(r.profile)),
};

/** Publish a kind of work (the Community's Publish menu): 作品管理 opens with that kind's steps over it, starting from
    choosing what (a pack of one's own or new files, a project), or writing (a film's notes, their film chosen first).
    An article, a plugin and a skill are published on pages of their own instead. */
/* the board a post was asked for in (the Posts page with a board chosen): the write page takes it once */
let boardAsked: string | null = null;
/** The board a post being written was asked for in, once (null: none, or already taken). */
export function takeAskedBoard(): string | null { const b = boardAsked; boardAsked = null; return b; }

/** `sort`: an asset's sort; for a post (`tutorial`), the board it is written in. */
export function askPublishKind(kind: PublishKind, sort?: string) {
  if (!requireAccount('publish', () => askPublishKind(kind, sort))) return;
  /* a post is written on its own page (library/ArticleWritePage), not over 作品管理 */
  if (kind === 'tutorial') { boardAsked = sort ?? null; openPlugins({ line: 'write', sub: `new:${Date.now().toString(36)}` }); return; }
  /* a plugin or a skill too, chosen on that page first (library/CodeSourcePage) */
  if (kind === 'code') { openPlugins({ line: `code-publish:${sort === 'skill' ? 'skill' : 'plugin'}` }); return; }
  asked = { pick: kind, ...(sort ? { sort } : {}) };
  tell();
  openPlugins({ line: 'publish' });
}

/** Official guide entries and the community document API. */
import type { Language } from '@/i18n';
import manual from '../../../../../../plugins/film/skills/film/SKILL.md?raw';

export interface Tutorial {
  id: 'quickstart' | 'intro' | 'studio' | 'manual' | 'cli' | 'sharing' | 'skills';
  path: string;
  level: 'start' | 'advanced';
  accent: string;
  file?: string;
}

export const TUTORIALS: readonly Tutorial[] = [
  { id: 'quickstart', path: 'quickstart/', file: 'quickstart', level: 'start', accent: '#3ccbd9' },
  { id: 'intro', path: '', file: 'introduction', level: 'start', accent: '#9b85ff' },
  { id: 'studio', path: 'studio/', file: 'studio', level: 'start', accent: '#ff7a45' },
  { id: 'manual', path: 'manual/', level: 'advanced', accent: '#f5b700' },
  { id: 'cli', path: 'cli/', file: 'cli', level: 'advanced', accent: '#34d399' },
  { id: 'sharing', path: 'community/', file: 'community', level: 'start', accent: '#ff5fa2' },
  { id: 'skills', path: 'community/skills/', file: 'community-skills', level: 'advanced', accent: '#5b8cff' },
];

export const guideSub = (id: Tutorial['id']) => `guide:${id}`;
export const guideBySub = (sub?: string | null) => TUTORIALS.find(guide => guideSub(guide.id) === sub);

const documents = import.meta.glob<string>('./community-guides/*/*.md', { query: '?raw', import: 'default' });
export async function readGuide(guide: Tutorial, language: Language): Promise<{ body: string; language: Language }> {
  const file = (locale: Language): (() => Promise<string>) | undefined => documents[`./community-guides/${locale}/${guide.file}.md`];
  const localized = file(language);
  const load = localized ?? file('en');
  const source = load ? await load() : manual.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/, '');
  return { body: source.replace(/^# [^\n]+\n+/, ''), language: localized ? language : 'en' };
}

export function guideFromLink(href: string): Tutorial | undefined {
  const match = /^(?:https:\/\/openfilm\.dev)?\/(?:zh\/|ja\/|ko\/|es\/)?docs(?:\/(.*?))?\/?$/.exec(href);
  if (!match) return undefined;
  const path = match[1] ? `${match[1].replace(/\/$/, '')}/` : '';
  return TUTORIALS.find(guide => guide.path === path);
}

/**
 * A document the Community lists, as its index gives it (studio/server/examples.mjs readTutorials): a film's notes
 * (作品说明), kept by the Community as a `tutorial` naming its film (`example:<owner>/<name>`); its words, licence,
 * length and pictures. Its cover is `/api/community/tutorials/<owner>/<name>/cover`.
 */
export interface CommunityTutorial {
  owner: string; name: string; title: string; description: string; language: string; tags: string[]; license: string;
  version: number; length: number; pictures: number; film?: string;
  /** its title and description in every language, as the Community translated them (lib/community-words) */
  words?: import('./community-words').Words;
}
/** A tutorial opened: its Markdown, and where its cover and pictures are fetched for a while. */
export interface CommunityTutorialRead {
  owner: string; name: string; version: number; title: string; about: string; language: string; tags: string[]; license: string;
  body: string; cover: string; pictures: Array<{ path: string; url: string }>; film?: string; at: string;
}
/** A tutorial to share: its Markdown names its pictures `pictures/<name>.jpg`, each kept here first (`keepPicture`). */
export interface TutorialRequest {
  language: string; agreed: true; name: string; title: string; about: string; body: string; tags: string[]; license: 'CC0-1.0' | 'CC-BY-4.0';
  cover: string; pictures: Array<{ id: string; as: string }>; film?: string; notes?: string;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String((body as { error?: unknown }).error ?? `Studio answered ${res.status}`));
  return body as T;
}

export const tutorialsApi = {
  list: () => call<{ tutorials: CommunityTutorial[] }>('community/tutorials').then((r) => r.tutorials),
  read: (owner: string, name: string) => call<{ tutorial: CommunityTutorialRead }>(`community/tutorials/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`).then((r) => r.tutorial),
  cover: (t: { owner: string; name: string }) => `/api/community/tutorials/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.name)}/cover`,
  /** any picture, kept here as a JPEG until the tutorial is shared: → its id, and where to see it */
  keepPicture: (file: Blob) => call<{ id: string; bytes: number }>('community/tutorial-pictures', { method: 'PUT', body: file, headers: { 'content-type': 'application/octet-stream' } })
    .then((r) => ({ id: r.id, url: `/api/community/tutorial-pictures/${r.id}` })),
  pictureUrl: (id: string) => `/api/community/tutorial-pictures/${id}`,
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

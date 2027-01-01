/**
 * The Community's words in every language (the cloud's community-translate.ts, read through studio/server's
 * community-words.mjs): the language a work's author wrote in, which languages of each of its words OpenFilm
 * translated, and its description, title and description in each. What the person reads is their language's, with
 * the way back to the author's own words when OpenFilm translated it; 作品管理 writes them (`wordsApi`).
 */
import { SourceError } from './project-sources.ts';

export interface Words {
  source: string;
  machine: Record<string, string[]>;
  about?: Record<string, string>;
  title?: Record<string, string>;
  description?: Record<string, string>;
}
type Field = 'about' | 'title' | 'description';

/** A word in the person's language: what to show, whether OpenFilm translated it, and its author's own. */
export function said(words: Words | undefined, field: Field, lang: string, original: string): { text: string; machine: boolean; original: string } {
  const text = words && lang !== words.source ? words[field]?.[lang]?.trim() : '';
  if (!words || !text) return { text: original, machine: false, original };
  return { text, machine: (words.machine[field] ?? []).includes(lang), original };
}
/** The text alone, in the person's language (cards and lists: no mark). */
export const wordIn = (words: Words | undefined, field: Field, lang: string, original: string) => said(words, field, lang, original).text;

/** Whose a work's words in a language are: its author's own language, theirs in another, OpenFilm's translation, or none yet. */
export type WordsBy = 'source' | 'author' | 'machine' | 'none';
export type EditedField = 'name' | 'about' | 'title' | 'description';
/** A work's words as its author edits them (GET/PUT /v1/community/works/words). */
export interface WorkWords {
  entry: string;
  source: string;
  fields: EditedField[];
  langs: Record<string, Partial<Record<EditedField, string>> & { by: Partial<Record<EditedField, WordsBy>> }>;
  /** whether the Community translates what no one wrote (false: a language no one wrote shows the author's words, nothing waits) */
  translating?: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${path}`, init);
  const body = await res.json().catch(() => ({})) as { error?: string; code?: string } & T;
  if (!res.ok) throw new SourceError(String(body.error ?? `Studio answered ${res.status}`), res.status, typeof body.code === 'string' ? body.code : null);
  return body;
}

export const wordsApi = {
  read: (entry: string) => call<{ words: WorkWords }>(`community/works/words?entry=${encodeURIComponent(entry)}`).then((r) => r.words),
  /** one language of them: in the author's own, its words; in another, theirs ('' gives it back to OpenFilm to translate) */
  write: (entry: string, lang: string, words: Partial<Record<EditedField, string>>) => call<{ words: WorkWords }>('community/works/words', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entry, lang, ...words }),
  }).then((r) => r.words),
};

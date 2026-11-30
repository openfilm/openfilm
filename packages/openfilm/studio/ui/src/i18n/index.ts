/**
 * The UI's words. `t('timeline.split')` looks up a dotted path in the chosen language's table, then in English; a
 * path in neither comes back as itself, so a typo shows on screen instead of an empty label. Placeholders (`{n}`) are
 * filled by the caller.
 *
 * The language is the person's choice in Settings → General, kept in localStorage `openfilm.language`, or the
 * system's ("system", the default: the first of the browser's languages there is a table for, else English). It is
 * shown as `<html lang>`, which an app embedding Studio reads to match it.
 */
import React from 'react';
import { en } from './en.ts';
import { es } from './es.ts';
import { ja } from './ja.ts';
import { ko } from './ko.ts';
import { zhCN } from './zh-CN.ts';

export const LANGUAGES = [
  { code: 'en', name: 'English', words: en },
  { code: 'zh-CN', name: '简体中文', words: zhCN },
  { code: 'ja', name: '日本語', words: ja },
  { code: 'ko', name: '한국어', words: ko },
  { code: 'es', name: 'Español', words: es },
] as const;

export type Language = (typeof LANGUAGES)[number]['code'];
export type LanguageChoice = Language | 'system';

const KEY = 'openfilm.language';

function node(table: unknown, path: string): unknown {
  let cur = table;
  for (const part of path.split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) cur = (cur as Record<string, unknown>)[part];
    else return null;
  }
  return cur;
}

function find(table: unknown, path: string): string | null {
  const found = node(table, path);
  return typeof found === 'string' ? found : null;
}

/** Every phrase under `path`, in `language` and in English: what a search through that part of the interface matches. */
export function phrasesUnder(path: string, language: Language = current()): string[] {
  const out: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === 'string') out.push(value);
    else if (value && typeof value === 'object') for (const v of Object.values(value)) collect(v);
  };
  collect(node(en, path));
  collect(node(brought.en, path));
  if (language !== 'en') {
    collect(node(LANGUAGES.find((l) => l.code === language)?.words, path));
    collect(node(brought[language], path));
  }
  return out;
}

/** The language a browser's list asks for, as one of ours: `zh-Hans-CN` and `zh` are 简体中文, `es-MX` is Español. */
export function languageFor(asked: readonly string[]): Language {
  for (const tag of asked) {
    const lower = tag.toLowerCase();
    if (lower.startsWith('zh')) {
      if (/^zh-(hant|tw|hk|mo)\b/.test(lower)) continue;
      return 'zh-CN';
    }
    const base = lower.split('-')[0];
    const found = LANGUAGES.find((l) => l.code === base);
    if (found) return found.code;
  }
  return 'en';
}

function savedChoice(): LanguageChoice {
  try {
    const value = localStorage.getItem(KEY);
    return LANGUAGES.some((l) => l.code === value) ? value as Language : 'system';
  } catch { return 'system'; }
}

function current(): Language {
  const choice = savedChoice();
  if (choice !== 'system') return choice;
  return typeof navigator === 'undefined' ? 'en' : languageFor(navigator.languages?.length ? navigator.languages : [navigator.language]);
}

/** The words plugins brought (addPluginWords), by language: `{ plugin: { <id>: … } }`. */
const brought: Partial<Record<Language, { plugin: Record<string, unknown> }>> = {};

/**
 * A plugin's own words, looked up as `plugin.<id>.…` (`t('plugin.<id>.title')`) by whoever uses useT, its element's
 * own root too. `files`: its `i18n/<language>.json` files by path, each a table of its words (nested as the UI's are),
 * as a plugin's source reads them in at build time:
 * `addPluginWords('<id>', import.meta.glob('<to the package>/plugins/<id>/i18n/*.json', { eager: true, import: 'default' }))`.
 * A word one language leaves out is said in English, as the UI's are. Called once, as its module loads.
 */
export function addPluginWords(id: string, files: Record<string, unknown>): void {
  for (const [path, words] of Object.entries(files)) {
    const language = LANGUAGES.find((l) => path.endsWith(`/${l.code}.json`))?.code;
    if (!language || !words || typeof words !== 'object') continue;
    (brought[language] ??= { plugin: {} }).plugin[id] = words;
  }
}

/** The language the page is in now (outside React: useLanguage follows it). */
export const currentLanguage = (): Language => current();

/** The path in `language`'s table, else in English's, else the path itself (a plugin's words, in its own tables). */
export function lookup(path: string, language: Language = current()): string {
  const words = LANGUAGES.find((l) => l.code === language)?.words;
  return (words && language !== 'en' ? find(words, path) ?? find(brought[language], path) : null) ?? find(en, path) ?? find(brought.en, path) ?? path;
}

const listeners = new Set<() => void>();
let shown: Language = current();

function apply() {
  shown = current();
  if (typeof document !== 'undefined') document.documentElement.lang = shown;
  for (const listener of listeners) listener();
}
if (typeof window !== 'undefined') {
  apply();
  window.addEventListener('languagechange', () => { if (savedChoice() === 'system') apply(); });
  /* another tab of Studio changed it */
  window.addEventListener('storage', (e) => { if (e.key === KEY) apply(); });
}

export function setLanguageChoice(choice: LanguageChoice) {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch { /* not kept past this page */ }
  apply();
}

const subscribe = (on: () => void) => { listeners.add(on); return () => { listeners.delete(on); }; };

/** The language shown now; a change draws again whoever uses it. */
export function useLanguage(): Language {
  return React.useSyncExternalStore(subscribe, () => shown, () => 'en' as Language);
}

/** The person's choice (or "system") and a way to change it. */
export function useLanguageChoice(): [LanguageChoice, (choice: LanguageChoice) => void] {
  const choice = React.useSyncExternalStore(subscribe, savedChoice, () => 'system' as LanguageChoice);
  return [choice, setLanguageChoice];
}

/** The translator for the language shown, steady until the language changes. */
export function useT(): (path: string) => string {
  const language = useLanguage();
  return React.useCallback((path: string) => lookup(path, language), [language]);
}

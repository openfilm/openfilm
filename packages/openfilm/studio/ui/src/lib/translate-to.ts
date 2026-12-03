/**
 * The language the Community's words (posts, comments) are put into on asking: the person's choice in Settings ›
 * Services › Translate to, kept on this computer as the app's language is (localStorage `openfilm.translateTo`), or
 * the system's (the default): the first language the computer is set to, which may be one the app is not in (on a
 * German computer the app shows in English and translates into German). Subtitles choose theirs in the editor.
 *
 *   const { target, choice, set } = useTranslateTo();   // target: 'de'; choice: 'system' or a code
 *   languageName('de', 'zh-CN')                          // '德语'
 */
import React from 'react';
import { currentLanguage } from '../i18n/index.ts';

/** The languages offered, the most read first, each named in itself. */
export const TRANSLATE_LANGUAGES: readonly { code: string; native: string }[] = [
  { code: 'en', native: 'English' },
  { code: 'zh-CN', native: '简体中文' },
  { code: 'zh-TW', native: '繁體中文' },
  { code: 'es', native: 'Español' },
  { code: 'ja', native: '日本語' },
  { code: 'ko', native: '한국어' },
  { code: 'fr', native: 'Français' },
  { code: 'de', native: 'Deutsch' },
  { code: 'pt', native: 'Português' },
  { code: 'ru', native: 'Русский' },
  { code: 'ar', native: 'العربية' },
  { code: 'hi', native: 'हिन्दी' },
  { code: 'id', native: 'Bahasa Indonesia' },
  { code: 'vi', native: 'Tiếng Việt' },
  { code: 'th', native: 'ไทย' },
  { code: 'it', native: 'Italiano' },
  { code: 'tr', native: 'Türkçe' },
  { code: 'pl', native: 'Polski' },
  { code: 'nl', native: 'Nederlands' },
  { code: 'uk', native: 'Українська' },
  { code: 'fa', native: 'فارسی' },
  { code: 'bn', native: 'বাংলা' },
  { code: 'ur', native: 'اردو' },
  { code: 'ms', native: 'Bahasa Melayu' },
  { code: 'fil', native: 'Filipino' },
  { code: 'sv', native: 'Svenska' },
  { code: 'da', native: 'Dansk' },
  { code: 'no', native: 'Norsk' },
  { code: 'fi', native: 'Suomi' },
  { code: 'cs', native: 'Čeština' },
  { code: 'sk', native: 'Slovenčina' },
  { code: 'hu', native: 'Magyar' },
  { code: 'ro', native: 'Română' },
  { code: 'bg', native: 'Български' },
  { code: 'el', native: 'Ελληνικά' },
  { code: 'he', native: 'עברית' },
  { code: 'hr', native: 'Hrvatski' },
  { code: 'sr', native: 'Српски' },
  { code: 'sl', native: 'Slovenščina' },
  { code: 'lt', native: 'Lietuvių' },
  { code: 'lv', native: 'Latviešu' },
  { code: 'et', native: 'Eesti' },
  { code: 'ca', native: 'Català' },
  { code: 'sw', native: 'Kiswahili' },
  { code: 'ta', native: 'தமிழ்' },
  { code: 'te', native: 'తెలుగు' },
];

const KEY = 'openfilm.translateTo';
/** a code Studio's `community/translate` takes */
const CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
/** older and other names of a language listed here */
const ALIASES: Record<string, string> = { nb: 'no', nn: 'no', tl: 'fil', iw: 'he', in: 'id' };

/**
 * The language a computer's list asks for (`navigator.languages`), as a translation target: its first, Chinese by
 * script (`zh-Hant-TW`, `zh-HK` are 繁體中文; `zh`, `zh-Hans-CN` 简体中文), others by their base (`de-AT` is de), a
 * language not listed here too (the model knows it); null when the list names none.
 */
export function translateLanguageFor(asked: readonly string[]): string | null {
  const tag = asked.find((t) => /^[a-z]{2,3}(?:-|$)/i.test(t))?.toLowerCase();
  if (!tag) return null;
  if (/^zh(?:-|$)/.test(tag)) return /^zh-(hant|tw|hk|mo)\b/.test(tag) ? 'zh-TW' : 'zh-CN';
  const base = tag.split('-')[0]!;
  return ALIASES[base] ?? base;
}

/** The same language to read: 简体 and 繁體 apart, every other by its base (en-GB is en). */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (c: string) => (/^zh(?:-(?:cn|sg|hans).*)?$/i.test(c) ? 'zh-CN' : /^zh-(?:tw|hk|mo|hant)/i.test(c) ? 'zh-TW' : c.split('-')[0]!.toLowerCase());
  return Boolean(a && b && norm(a) === norm(b));
}

/** A language's name in the language shown (`de` in Chinese: 德语); its own name, else its code, when there is none. */
export function languageName(code: string, shown: string): string {
  const named = /^zh(?:-CN)?$/i.test(code) ? 'zh-Hans' : /^zh-TW$/i.test(code) ? 'zh-Hant' : code;
  try {
    const name = new Intl.DisplayNames([shown], { type: 'language', fallback: 'none' }).of(named);
    if (name) return name;
  } catch { /* a code it does not take */ }
  return TRANSLATE_LANGUAGES.find((l) => l.code === code)?.native ?? code;
}

function savedChoice(): string {
  try {
    const value = localStorage.getItem(KEY);
    return value && CODE.test(value) ? value : 'system';
  } catch { return 'system'; }
}

/** The system's language as a target: the computer's first, else the app's. */
export function systemTranslateLanguage(): string {
  const asked = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  return translateLanguageFor(asked) ?? currentLanguage();
}

/** The language words are put into now (outside React: useTranslateTo follows it). */
export const translateTarget = (): string => {
  const choice = savedChoice();
  return choice === 'system' ? systemTranslateLanguage() : choice;
};

const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', changed);
  /* another window of Studio changed it */
  window.addEventListener('storage', (e) => { if (e.key === KEY) changed(); });
}
const subscribe = (on: () => void) => { listeners.add(on); return () => { listeners.delete(on); }; };

/** Choose the language ('system': the computer's), on this computer. */
export function setTranslateTo(choice: string): void {
  try {
    if (choice === 'system' || !CODE.test(choice)) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch { /* not kept past this page */ }
  changed();
}

/** The person's choice ('system' or a code), the language it stands for, and a way to change it. */
export function useTranslateTo(): { choice: string; target: string; set: (choice: string) => void } {
  const choice = React.useSyncExternalStore(subscribe, savedChoice, () => 'system');
  const system = React.useSyncExternalStore(subscribe, systemTranslateLanguage, () => 'en');
  return { choice, target: choice === 'system' ? system : choice, set: setTranslateTo };
}

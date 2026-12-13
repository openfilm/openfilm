/**
 * The language a film's words are in as Publish starts it (River, 2026-12-11: "the language when publishing had better
 * be told from the subtitles; English when none, or when it cannot be told"): the one the person chose (in its draft,
 * or the film's as the Community lists it), else the one its subtitles are written in, told on this computer by their
 * script and commonest words (translate-text textLanguage, never a model), else English. Only the Community's five;
 * its Chinese is one, 繁體 too.
 *
 *   filmWordsLanguage('ja', 'This is a film') // 'ja' from the user
 *   filmWordsLanguage('', '')                 // 'en' by default
 */
import { textLanguage } from './translate-text.ts';

/** The languages a film's words are written in (the Community's five). */
export const WORDS_LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'] as const;

/** The Community's language its subtitles are written in; null when there are none, or it cannot be told, or it is not one of the five. */
export function subtitlesLanguage(subtitles: string | null | undefined): string | null {
  const told = subtitles ? textLanguage(subtitles) : null;
  if (!told) return null;
  if (told.startsWith('zh')) return 'zh-CN';
  return (WORDS_LANGUAGES as readonly string[]).includes(told) ? told : null;
}

/** The language a film's words are in: the one chosen (one of the five), else its subtitles', else English. */
export function filmWordsLanguage(chosen: string | null | undefined, subtitles: string | null | undefined): string {
  if (chosen && (WORDS_LANGUAGES as readonly string[]).includes(chosen)) return chosen;
  return subtitlesLanguage(subtitles) ?? 'en';
}

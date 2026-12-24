import type { Language } from '@/i18n';
import type { LibraryVoice } from '@/lib/library-voices';
import { languageName, mannersOf, usesOf, wordOfUse } from '@/lib/voice-words';

/**
 * Under a voice's name: `女声 · 温柔、平静`, with its language where voices of several are together. One its service says
 * no such thing of is told by what it is good for (`男声 · 讲故事`).
 */
export function voiceWords(voice: LibraryVoice, lang: Language, t: (key: string) => string, withLanguage = true): string {
  const who = voice.gender === 'f' || voice.gender === 'm' ? t(`libraryPage.voice_${voice.gender}`) : '';
  const how = mannersOf(voice, lang);
  const manners = (how.length ? how : usesOf(voice).slice(0, 2).map((use) => wordOfUse(use, lang))).join(lang === 'zh-CN' || lang === 'ja' ? '、' : ', ');
  return [withLanguage && voice.language ? languageName(voice.language.split('-')[0]!, lang) : '', who, manners].filter(Boolean).join(' · ');
}

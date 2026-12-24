import type { Project } from '@/api';
import type { Language } from '@/i18n';
import { whenOf } from '@/lib/library-shoots';
import type { OwnFile } from '@/lib/library-wall';
import { fillIn, listed } from './words';

/** Which films a file is in, or when it was taken and that it is in none yet. */
export function usedIn(file: OwnFile, films: readonly Project[], t: (key: string) => string, lang: Language): string {
  const names = (file.used ?? []).flatMap((id) => films.find((film) => film.id === id)?.name ?? []);
  if (names.length) return fillIn(t('libraryPage.usedIn'), { films: listed(names.slice(0, 2), lang) + (names.length > 2 ? '…' : '') });
  return fillIn(t('libraryPage.notUsed'), { when: whenOf(file.takenMs, file.takenMs, lang, Date.now()) });
}

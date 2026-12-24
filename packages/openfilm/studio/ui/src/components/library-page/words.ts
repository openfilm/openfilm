/** How the Library says a length, a size, a name, a count of several things. */
import { diskOf } from '@/lib/library-away';
import type { Language } from '@/i18n';
import type { LibraryItem } from '@/lib/library';
import { nameIn, OTHER, partsOf } from '@/lib/library-parts';
import { bareName, isCountedName, sortOf, type Sort, type Thing } from './things';
import type { OwnFile } from '@/lib/library-wall';

type T = (path: string) => string;
export const fillIn = (text: string, values: Record<string, string | number>): string => Object.entries(values).reduce((said, [key, value]) => said.replaceAll(`{${key}}`, String(value)), text);
/** What is away, in a few words: the disk by its name, or the folder. `at`: where the library should be. */
export const awaySaid = (t: (key: string) => string, at: string): string => (diskOf(at) ? fillIn(t('libraryPage.diskAway'), { disk: diskOf(at) }) : t('libraryPage.libraryLost'));
/** What went wrong, said in the person's language by whoever threw it. Any other error is the machine's own words: `otherwise` is said for it. */
export class Told extends Error {}
export const toldOf = (error: unknown, otherwise: string): string => (error instanceof Told ? error.message : otherwise);
/** Chinese beside Latin letters and numbers, with the space between them that it is set with. */
export const spaced = (text: string, lang: Language): string => (lang === 'zh-CN' ? text.replace(/(\p{Script=Han})(?=[A-Za-z0-9])|([A-Za-z0-9])(?=\p{Script=Han})/gu, '$1$2 ') : text);

/** 0:37, 1:04:09. */
export function clock(ms: number): string {
  const all = Math.max(0, Math.round(ms / 1000));
  const [h, m, s] = [Math.floor(all / 3600), Math.floor((all % 3600) / 60), all % 60];
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
/** A sound's length as one says it: 0.7 秒 under a minute. */
export const seconds = (ms: number, t: T): string => (ms < 60_000 ? fillIn(t('assetDrawer.seconds'), { s: ms < 9950 ? Math.max(0.1, Math.round(ms / 100) / 10) : Math.round(ms / 1000) }) : clock(ms));

export function bytes(size: number): string {
  if (size < 1000) return `${size} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = size;
  let unit = -1;
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit += 1; }
  return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

/** What someone who only wants their photo calls it: its name when it was given one, else what it is. */
export function plainName(file: OwnFile, t: T): string {
  if (!isCountedName(file.name)) return bareName(file.name);
  return t(file.kind === 'video' ? 'libraryPage.a_video' : file.kind === 'audio' ? 'libraryPage.an_audio' : 'libraryPage.an_image');
}
/** A thing's name where it is picked: as it is on its page. */
export const nameOfThing = (thing: Thing, chat: boolean, t: T): string => {
  const file = thing.kind === 'file' ? thing.file : thing.kind === 'gone' && !thing.gone.folder ? thing.gone.file : undefined;
  return file && chat ? plainName(file, t) : thing.name;
};

/** `2 张照片、1 首音乐`: how many there are of each, in the order they first come. */
export function counted(things: readonly Thing[], t: T, lang: Language): string {
  const of = new Map<Sort, number>();
  for (const thing of things) { const sort = sortOf(thing); of.set(sort, (of.get(sort) ?? 0) + 1); }
  const said = [...of].map(([sort, n]) => fillIn(t(`libraryPage.${n === 1 ? 'one' : 'many'}_${sort}`), { n }));
  return lang === 'zh-CN' ? said.join('、') : lang === 'ja' ? said.join('、') : said.join(', ');
}
/** Several said one after another, as the language joins them. */
export const listed = (words: readonly string[], lang: Language): string => words.join(lang === 'zh-CN' || lang === 'ja' ? '、' : ', ');

/** What a thing feels like or is for, in the words its page is parted by. */
export const feelOf = (item: LibraryItem, lang: Language): string[] => partsOf(item).map((part) => nameIn(part.name, lang));
export const partOf = (item: LibraryItem, lang: Language): string => feelOf(item, lang)[0] ?? nameIn(OTHER, lang);

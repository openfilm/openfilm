/**
 * What is asked of the Library: words, and conditions, which can be said as words too (竖屏 没用过 海边). A condition typed
 * is the same as one pressed in the filter. Several of one group (tall, square) are any of them, those of different
 * groups all of them.
 *
 * A file answers by its name, the folders it is in, what the person wrote of it and what took it; a thing of the
 * library by its name in every language, what it is tagged with and the parts of its page it is in.
 */
import type { LibraryItem } from './library';
import { partWords } from './library-parts.ts';
import { dayOf } from './library-shoots.ts';
import type { OwnFile } from './library-wall';

export type ConditionId = 'video' | 'photo' | 'audio' | 'doc' | 'wide' | 'tall' | 'square' | 'pano' | 'short' | 'mid' | 'long' | 'today' | 'yesterday' | 'week' | 'month' | 'earlier' | 'phone' | 'camera' | 'drone' | 'own' | 'made' | 'free' | 'unused' | 'used' | 'untagged' | 'starred' | 'noted';
/** The month or the year it was taken in (`on:2026-10`, `on:2025`). */
export type TakenIn = `on:${string}`;
/** Something its picture shows, by what this computer calls it (lib/library-seen). */
export type Shows = `sees:${string}`;
/** The colours a picture can be said to be of (studio/server library-colours.mjs), as they stand in the filter. */
export const TONES = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'black', 'grey', 'white'] as const;
export type Tone = (typeof TONES)[number];
/** Of that colour, most of it. */
export type OfColor = `color:${Tone}`;
/** Under that tag of the person's own. */
export type Tagged = `tag:${string}`;
/** In that film, by its id. */
export type InFilm = `film:${string}`;
export type Condition = ConditionId | TakenIn | Shows | OfColor | Tagged | InFilm;
/** The first word of each is the one shown, in the order the app's languages come: English, Chinese, Japanese, Korean, Spanish. */
const WORDS: Readonly<Record<ConditionId, readonly (readonly string[])[]>> = {
  video: [['video', 'videos'], ['视频'], ['動画'], ['동영상', '영상'], ['vídeo', 'vídeos', 'video']],
  photo: [['photo', 'photos', 'picture'], ['照片', '图片'], ['写真'], ['사진'], ['foto', 'fotos']],
  audio: [['sound', 'audio'], ['声音', '录音'], ['音声'], ['소리'], ['sonido', 'audio']],
  doc: [['document', 'documents'], ['文稿', '文档'], ['書類'], ['문서'], ['documento', 'documentos']],
  tall: [['vertical', 'portrait'], ['竖屏', '竖拍'], ['縦'], ['세로'], ['vertical']],
  wide: [['horizontal', 'landscape'], ['横屏', '横拍'], ['横'], ['가로'], ['horizontal']],
  square: [['square'], ['方的', '方形', '正方形'], ['正方形'], ['정사각형'], ['cuadrado']],
  pano: [['panorama'], ['全景', '超宽'], ['パノラマ'], ['파노라마'], ['panorámica']],
  short: [['under 10 s'], ['10 秒内', '10秒内', '10秒以内'], ['10秒以内'], ['10초 이내'], ['menos de 10 s']],
  mid: [['10 s to 1 min'], ['10 秒到 1 分钟', '10秒到1分钟'], ['10秒〜1分'], ['10초~1분'], ['de 10 s a 1 min']],
  long: [['over 1 min'], ['1 分钟以上', '1分钟以上'], ['1分以上'], ['1분 이상'], ['más de 1 min']],
  today: [['today'], ['今天'], ['今日'], ['오늘'], ['hoy']],
  yesterday: [['yesterday'], ['昨天'], ['昨日'], ['어제'], ['ayer']],
  week: [['this week'], ['这几天', '最近七天'], ['この一週間'], ['최근 7일'], ['esta semana']],
  month: [['this month'], ['这个月', '本月'], ['今月'], ['이번 달'], ['este mes']],
  earlier: [['before this month'], ['更早', '更早的'], ['先月以前'], ['지난달 이전'], ['antes de este mes']],
  phone: [['phone'], ['手机'], ['スマホ'], ['휴대폰'], ['móvil']],
  camera: [['camera'], ['相机'], ['カメラ'], ['카메라'], ['cámara']],
  drone: [['drone'], ['无人机'], ['ドローン'], ['드론'], ['dron']],
  own: [['my own'], ['自己的', '自己拍的'], ['自分の'], ['내 것'], ['propios']],
  made: [['made by AI'], ['AI 做的', 'AI做的', 'AI生成'], ['AI 製', 'AI製'], ['AI가 만든'], ['hechos con IA']],
  free: [['free footage'], ['免费素材'], ['フリー素材'], ['무료 소재'], ['material libre']],
  unused: [['unused'], ['没用过', '没用过的'], ['未使用'], ['안 쓴'], ['sin usar']],
  used: [['used in a film', 'in a film'], ['用过', '用过的'], ['使用済み'], ['이미 쓴'], ['ya usados']],
  starred: [['starred'], ['收藏的'], ['お気に入り'], ['즐겨찾기'], ['favoritos']],
  untagged: [['untagged'], ['没有标签', '没标签'], ['タグなし'], ['태그 없음'], ['sin etiquetas']],
  noted: [['with a note'], ['记过的', '记过一句的'], ['メモあり'], ['메모한'], ['con nota']],
};
const COLORS: Readonly<Record<Tone, readonly string[]>> = {
  red: ['red', '红色', '赤', '빨간색', 'rojo'], orange: ['orange', '橙色', 'オレンジ', '주황색', 'naranja'], yellow: ['yellow', '黄色', '黄色', '노란색', 'amarillo'],
  green: ['green', '绿色', '緑', '초록색', 'verde'], teal: ['teal', '青色', '青緑', '청록색', 'turquesa'], blue: ['blue', '蓝色', '青', '파란색', 'azul'],
  purple: ['purple', '紫色', '紫', '보라색', 'morado'], pink: ['pink', '粉色', 'ピンク', '분홍색', 'rosa'], brown: ['brown', '棕色', '茶色', '갈색', 'marrón'],
  black: ['black', '黑色', '黒', '검은색', 'negro'], grey: ['grey', '灰色', 'グレー', '회색', 'gris'], white: ['white', '白色', '白', '흰색', 'blanco'],
};
const LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const place = (lang: string) => Math.max(0, LANGUAGES.indexOf(lang));
const MONTHS: Readonly<Record<string, readonly string[]>> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
};
const takenIn = (year: number, month?: number): TakenIn => `on:${year}${month ? `-${String(month).padStart(2, '0')}` : ''}`;
/** A condition's word, as it is typed and shown. What a picture shows has its word from what looked at it (`seen`). */
export function conditionWord(id: Condition, lang: string, seen?: (thing: string) => string | undefined): string {
  if (id.startsWith('sees:')) return seen?.(id.slice(5)) ?? id.slice(5).replaceAll('_', ' ');
  if (id.startsWith('color:')) return COLORS[id.slice(6) as Tone][place(lang)]!;
  if (id.startsWith('tag:')) return id.slice(4);
  if (id.startsWith('film:')) return '';
  if (!id.startsWith('on:')) return WORDS[id as ConditionId][place(lang)]![0]!;
  const [year, month] = id.slice(3).split('-').map(Number) as [number, number?];
  if (lang === 'ko') return `${year}년${month ? ` ${month}월` : ''}`;
  const names = MONTHS[lang];
  if (!names) return `${year}年${month ? `${month}月` : ''}`;
  return month ? `${names[month - 1]} ${year}` : `${lang === 'es' ? 'en' : 'in'} ${year}`;
}
const GROUPS = {
  kind: ['video', 'photo', 'audio', 'doc'], shape: ['wide', 'tall', 'square', 'pano'], length: ['short', 'mid', 'long'],
  day: ['today', 'yesterday', 'week', 'month', 'earlier'], by: ['phone', 'camera', 'drone', 'own', 'made', 'free'], use: ['unused', 'used'], star: ['starred'], note: ['noted'], tag: ['untagged'],
} as const satisfies Record<string, readonly ConditionId[]>;
export type Group = keyof typeof GROUPS | 'sees' | 'color' | 'film';
const GROUP_OF = new Map<string, Group>((Object.keys(GROUPS) as (keyof typeof GROUPS)[]).flatMap((group) => GROUPS[group].map((id): [string, Group] => [id, group])));
export const groupOf = (id: Condition): Group => GROUP_OF.get(id) ?? (id.startsWith('on:') ? 'day' : id.startsWith('color:') ? 'color' : id.startsWith('tag:') ? 'tag' : id.startsWith('film:') ? 'film' : 'sees');
/** Whether it is one: what was kept may be from another version of the app. */
export const isCondition = (id: string): id is Condition => GROUP_OF.has(id) || /^on:\d{4}(-(0[1-9]|1[0-2]))?$/.test(id) || /^(sees|tag|film):./.test(id) || (id.startsWith('color:') && TONES.includes(id.slice(6) as Tone));

const spaced = (text: string) => text.toLowerCase().trim().replace(/\s+/g, ' ');
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface Asked { conditions: Condition[]; words: string[] }
/** What a line asks for: its conditions, by the words of `lang` (longest first), and the words left. */
export function parseSearch(query: string, lang: string, now = Date.now()): Asked {
  let rest = ` ${spaced(query)} `;
  const at = new Map<Condition, number>();
  const phrases = (Object.keys(WORDS) as ConditionId[]).flatMap((id) => WORDS[id][place(lang)]!.map((word) => ({ id, word: spaced(word) }))).sort((a, b) => b.word.length - a.word.length);
  for (const { id, word } of phrases) {
    const found = new RegExp(`\\s${escaped(word)}(?=\\s)`).exec(rest);
    if (!found) continue;
    /* what is told stays as long as it was, so that each is known by where it stood */
    rest = blank(rest, found);
    if (!at.has(id)) at.set(id, found.index);
  }
  for (const [said, on] of dates(lang, now)) for (let found = said.exec(rest); found; found = said.exec(rest)) { rest = blank(rest, found); const id = on(found); if (!at.has(id)) at.set(id, found.index); }
  return { conditions: [...at].sort((a, b) => a[1] - b[1]).map(([id]) => id), words: rest.split(' ').filter(Boolean) };
}
const blank = (text: string, { index, 0: found }: RegExpExecArray) => `${text.slice(0, index)}${' '.repeat(found.length)}${text.slice(index + found.length)}`;
/** A month and a year as they are said (2026年10月, Oct 2026), a year alone (2025年, in 2025), a month alone: the last there was. */
function dates(lang: string, now: number): [RegExp, (found: RegExpExecArray) => TakenIn][] {
  const names = MONTHS[lang];
  if (names) {
    const said = names.map((name) => name.toLowerCase()).join('|');
    return [
      [new RegExp(`\\s(${said})[a-záéíóú]*\\.?(?: de)? (\\d{4})(?=\\s)`), (found) => takenIn(Number(found[2]), said.split('|').indexOf(found[1]!) + 1)],
      [new RegExp(`\\s${lang === 'es' ? 'en' : 'in'} (\\d{4})(?=\\s)`), (found) => takenIn(Number(found[1]))],
    ];
  }
  const today = new Date(now);
  return [
    [/\s(\d{4}) ?[年년] ?(1[0-2]|0?[1-9]) ?[月월](?=\s)/, (found) => takenIn(Number(found[1]), Number(found[2]))],
    [/\s(\d{4}) ?[年년](?=\s)/, (found) => takenIn(Number(found[1]))],
    [/\s(1[0-2]|0?[1-9]) ?[月월](?=\s)/, (found) => takenIn(today.getFullYear() - (Number(found[1]) > today.getMonth() + 1 ? 1 : 0), Number(found[1]))],
  ];
}
/** The line with a condition said in it, or taken out of it. */
export function toggleCondition(query: string, id: Condition, lang: string): string {
  const { conditions, words } = parseSearch(query, lang);
  const next = conditions.includes(id) ? conditions.filter((one) => one !== id) : [...conditions, id];
  return [...next.map((one) => conditionWord(one, lang)), ...words].join(' ');
}

const PHONE = /iphone|ipad|pixel|galaxy|sm-|huawei|honor|xiaomi|redmi|oppo|vivo|oneplus|phone/i;
const DRONE = /dji|mavic|fc\d{3,}|autel|parrot/i;
/** What is asked is known with more than the file: which are starred, what each picture shows and of what colour it is, what day it is. */
export interface Known { starred: ReadonlySet<string>; /** what a file's picture shows, by its path */ sees?: ((path: string) => ReadonlySet<string> | undefined) | undefined; /** the colours it is of */ colors?: ((path: string) => ReadonlySet<string> | undefined) | undefined; now?: number }
/* the edges of the days that are asked for, worked out once for as long as it is the same minute */
let edges = { of: -1, today: 0, tomorrow: 0, yesterday: 0, week: 0, month: 0 };
function edgesOf(now: number) {
  const of = Math.floor(now / 60_000);
  if (edges.of !== of) {
    const d = new Date(now);
    const day = (days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
    edges = { of, today: day(0), tomorrow: day(1), yesterday: day(-1), week: now - 7 * 86400e3, month: new Date(d.getFullYear(), d.getMonth(), 1).getTime() };
  }
  return edges;
}
export function meets(file: OwnFile, id: Condition, { starred, sees, colors, now = Date.now() }: Known): boolean {
  if (id.startsWith('sees:')) return Boolean(sees?.(file.path)?.has(id.slice(5)));
  if (id.startsWith('color:')) return Boolean(colors?.(file.path)?.has(id.slice(6)));
  if (id.startsWith('tag:')) return Boolean(file.tags?.includes(id.slice(4)));
  if (id.startsWith('film:')) return Boolean(file.used?.includes(id.slice(5)));
  if (id.startsWith('on:')) return dayOf(file.takenMs).startsWith(`${id.slice(3)}-`);
  switch (id as ConditionId) {
    case 'video': return file.kind === 'video';
    case 'photo': return file.kind === 'image';
    case 'audio': return file.kind === 'audio';
    case 'doc': return file.kind === 'other' || file.kind === 'mg';
    case 'tall': return Boolean(file.w && file.h && file.h > file.w * 1.05);
    case 'wide': return Boolean(file.w && file.h && file.w > file.h * 1.05);
    case 'square': return Boolean(file.w && file.h && file.w <= file.h * 1.05 && file.h <= file.w * 1.05);
    case 'pano': return Boolean(file.w && file.h && file.w > file.h * 2.4);
    case 'short': return Boolean(file.durationMs && file.durationMs < 10_000);
    case 'mid': return Boolean(file.durationMs && file.durationMs >= 10_000 && file.durationMs < 60_000);
    case 'long': return Boolean(file.durationMs && file.durationMs >= 60_000);
    case 'today': return file.takenMs >= edgesOf(now).today && file.takenMs < edgesOf(now).tomorrow;
    case 'yesterday': return file.takenMs >= edgesOf(now).yesterday && file.takenMs < edgesOf(now).today;
    case 'week': return file.takenMs > edgesOf(now).week;
    case 'month': return file.takenMs >= edgesOf(now).month;
    case 'earlier': return file.takenMs < edgesOf(now).month;
    case 'phone': return Boolean(file.by && PHONE.test(file.by));
    case 'camera': return Boolean(file.by && !PHONE.test(file.by) && !DRONE.test(file.by));
    case 'drone': return Boolean(file.by && DRONE.test(file.by));
    case 'own': return !file.made && !file.from;
    case 'made': return Boolean(file.made);
    case 'free': return Boolean(file.from);
    case 'unused': return !file.used?.length;
    case 'used': return Boolean(file.used?.length);
    case 'starred': return starred.has(file.path);
    case 'noted': return Boolean(file.note);
    case 'untagged': return !file.tags?.length;
  }
}
/** The conditions by the group each is of. */
export function inGroups(conditions: readonly Condition[]): ReadonlyMap<Group, readonly Condition[]> {
  const groups = new Map<Group, Condition[]>();
  for (const id of conditions) { const of = groupOf(id); const had = groups.get(of); if (had) had.push(id); else groups.set(of, [id]); }
  return groups;
}
/** Those that meet what is asked: any of each group, and all the groups. */
export function narrowed(files: readonly OwnFile[], conditions: readonly Condition[], known: Known): readonly OwnFile[] {
  if (!conditions.length) return files;
  const groups = [...inGroups(conditions).values()];
  return files.filter((file) => groups.every((group) => group.some((id) => meets(file, id, known))));
}

const fold = (text: string) => text.toLowerCase().normalize('NFKC');
const wordsOfFile = (file: OwnFile) => fold(`${file.name} ${file.dir} ${file.note ?? ''} ${(file.tags ?? []).join(' ')} ${file.by ?? ''}`);
/** One's files that answer: all of the conditions, and every word somewhere in what is known of them; those named so first. */
export function findFiles(files: readonly OwnFile[], asked: Asked, known: Known): OwnFile[] {
  const words = asked.words.map(fold);
  const found = narrowed(files, asked.conditions, known).filter((file) => { const said = words.length ? wordsOfFile(file) : ''; return words.every((word) => said.includes(word)); });
  const named = (file: OwnFile) => words.length > 0 && words.every((word) => fold(file.name).includes(word));
  return found.sort((a, b) => Number(named(b)) - Number(named(a)) || b.takenMs - a.takenMs);
}

const known = new WeakMap<LibraryItem, { names: string; all: string }>();
function wordsOfItem(item: LibraryItem) {
  let said = known.get(item);
  if (!said) {
    const names = fold(Object.values(item.name).join(' '));
    said = { names, all: `${names} ${fold((item.tags ?? []).join(' '))} ${fold(Object.values(item.words?.about ?? {}).join(' '))} ${partWords(item)}` };
    known.set(item, said);
  }
  return said;
}
/** The library's things that answer, those named so first, in the order given among equals. */
export function findItems(items: readonly LibraryItem[], words: readonly string[]): LibraryItem[] {
  const wanted = words.map(fold);
  if (!wanted.length) return [];
  const named: LibraryItem[] = [];
  const others: LibraryItem[] = [];
  for (const item of items) {
    const said = wordsOfItem(item);
    if (!wanted.every((word) => said.all.includes(word))) continue;
    (wanted.every((word) => said.names.includes(word)) ? named : others).push(item);
  }
  return [...named, ...others];
}

/** One's files that answer, by why they do. */
export interface Answered {
  /** by their own name */
  named: OwnFile[];
  /** by the folder they are in: all of it */
  folders: { dir: string; name: string; files: OwnFile[] }[];
  /** by what was written of them */
  noted: OwnFile[];
  /** by what took them */
  taken: OwnFile[];
}
export function whyFound(files: readonly OwnFile[], words: readonly string[]): Answered {
  const wanted = words.map(fold);
  const has = (text: string) => wanted.every((word) => text.includes(word));
  const out: Answered = { named: [], folders: [], noted: [], taken: [] };
  const folders = new Map<string, Answered['folders'][number]>();
  for (const file of files) {
    const name = fold(file.name);
    if (has(name)) { out.named.push(file); continue; }
    /* the first folder on the way down to it that, with its name, has all the words */
    const steps = file.dir ? file.dir.split('/') : [];
    const at = steps.findIndex((_, i) => has(`${name} ${fold(steps.slice(0, i + 1).join(' '))}`));
    if (at < 0) { (has(fold(`${file.name} ${file.dir} ${file.note ?? ''} ${(file.tags ?? []).join(' ')}`)) ? out.noted : out.taken).push(file); continue; }
    const dir = steps.slice(0, at + 1).join('/');
    let folder = folders.get(dir);
    if (!folder) { folder = { dir, name: steps[at]!, files: [] }; folders.set(dir, folder); out.folders.push(folder); }
    folder.files.push(file);
  }
  return out;
}
/** Anything else that answers by its words: a skill, a voice, a role. */
export const answers = (words: readonly string[], text: string): boolean => { const all = fold(text); return words.length > 0 && words.map(fold).every((word) => all.includes(word)); };

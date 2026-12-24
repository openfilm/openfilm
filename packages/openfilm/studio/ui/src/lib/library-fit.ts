/**
 * Which pieces of music and which looks go with a film, and why: told from what is known of both, the film's name, how long it is, how
 * quickly it cuts and whether someone talks in it; the piece's length, its beat, how full it is and what it was made
 * for. Each comes with its reasons, which are what the person reads: one with none is not offered.
 */
import type { Language } from '../i18n';
import type { LibraryItem } from './library';

type Names = readonly [en: string, zh: string, ja: string, ko: string, es: string];
const LANGUAGES: readonly Language[] = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const say = (names: Names, lang: Language) => names[Math.max(0, LANGUAGES.indexOf(lang))]!;

/** What is known of a film. */
export interface FilmFacts {
  name: string;
  durationMs: number;
  /** how long a shot of it stays, on average; 0: one shot, or none */
  shotMs: number;
  talks: boolean;
}

/** What a film's name says it is about, the music made for that, the looks its pictures go in, and how it is said. */
const ABOUT: readonly { words: RegExp; tags: readonly string[]; looks?: readonly string[]; name: Names }[] = [
  { words: /旅|游记|出行|公路|京都|海边|trip|travel|journey|여행|viaje/i, tags: ['travel', 'folk'], looks: ['travel', 'nature'], name: ['Goes with travel', '适合旅行', '旅に合う', '여행에 어울림', 'Va con un viaje'] },
  { words: /美食|咖啡|探店|餐|吃|烘焙|菜|caf[eé]|coffee|food|cook|recipe|料理|カフェ|카페|음식|요리|comida|cocina/i, tags: ['cooking', 'lofi', 'jazz'], looks: ['cooking', 'food'], name: ['Goes with food and cafés', '适合美食和探店', '料理やカフェに合う', '음식·카페에 어울림', 'Va con comida y cafés'] },
  { words: /生日|派对|婚|新年|春节|圣诞|节日|贺|birthday|party|wedding|new year|christmas|holiday|誕生|お祝い|생일|결혼|새해|cumple|boda|fiesta|navidad/i, tags: ['holiday', 'happy', 'romantic'], looks: ['happy', 'romantic'], name: ['Goes with a celebration', '适合庆祝', 'お祝いに合う', '축하하는 날에 어울림', 'Va con una celebración'] },
  { words: /品牌|产品|发布|宣传|公司|企业|开箱|新品|brand|product|launch|promo|company|corporate|ブランド|製品|会社|브랜드|제품|회사|marca|producto|empresa/i, tags: ['corporate', 'tech', 'confident'], looks: ['minimal', 'fashion', 'clean'], name: ['Goes with a product or a brand', '适合产品和品牌', '商品やブランドに合う', '제품·브랜드에 어울림', 'Va con un producto o una marca'] },
  { words: /教程|科普|讲解|课|说明|知识|步骤|tutorial|explain|how to|lesson|course|解説|講座|강의|설명|curso|c[oó]mo/i, tags: ['explainer', 'focused', 'documentary'], name: ['Goes with explaining', '适合讲解', '解説に合う', '설명에 어울림', 'Va con una explicación'] },
  { words: /孩子|宝宝|儿童|猫|狗|宠物|kid|baby|child|\bcats?\b|\bdogs?\b|\bpets?\b|子ども|赤ちゃん|아이|아기|강아지|고양이|niñ|beb[eé]|mascota/i, tags: ['kids', 'playful'], looks: ['cute', 'playful', 'happy'], name: ['Goes with children and pets', '适合孩子和宠物', '子どもやペットに合う', '아이·반려동물에 어울림', 'Va con niños y mascotas'] },
  { words: /预告|大片|悬疑|trailer|teaser|thriller|予告|예고|tr[aá]iler/i, tags: ['trailer', 'cinematic', 'epic'], looks: ['trailer', 'epic', 'cinematic-look'], name: ['Goes with a trailer', '适合预告片', '予告編に合う', '예고편에 어울림', 'Va con un tráiler'] },
  { words: /夜|city|night|都市|城市|街|도시|밤|ciudad|noche/i, tags: ['city', 'night'], looks: ['night', 'city', 'neon'], name: ['Goes with the city at night', '适合城市和夜晚', '街や夜に合う', '도시와 밤에 어울림', 'Va con la ciudad de noche'] },
  { words: /vlog|日常|周末|生活|日记|diary|daily|weekend|日記|일상|주말|diario|semana/i, tags: ['vlog', 'morning'], looks: ['vlog', 'morning', 'airy'], name: ['Goes with everyday life', '适合日常', '日常に合う', '일상에 어울림', 'Va con el día a día'] },
];
const WHY: Readonly<Record<'same' | 'quiet' | 'fast' | 'slow', Names>> = {
  same: ['{s} s, as long as the film', '{s} 秒，和片子差不多长', '{s}秒、作品とほぼ同じ長さ', '{s}초, 작품과 비슷한 길이', '{s} s, lo que dura el vídeo'],
  quiet: ['quiet under the talking', '安静，不抢说话', '話し声のじゃまをしない', '말소리를 가리지 않음', 'no tapa la voz'],
  fast: ['keeps up with quick cuts', '跟得上快节奏的剪切', '速いカットに合う', '빠른 컷에 맞음', 'sigue los cortes rápidos'],
  slow: ['slow, for long shots', '慢，配得上长镜头', 'ゆっくり、長いショット向き', '느려서 긴 장면에 맞음', 'lenta, para planos largos'],
};

type Piece = Pick<LibraryItem, 'id' | 'tags' | 'durationMs'> & { bpm?: number; energy?: number };
/** Why a piece goes with the film, the strongest reason first; none: it does not, or nothing says so. */
export function fitOf(piece: Piece, film: FilmFacts, lang: Language): { score: number; why: string } | null {
  const tags = new Set(piece.tags ?? []);
  const reasons: [score: number, said: string][] = [];
  const about = ABOUT.find((one) => one.words.test(film.name) && one.tags.some((tag) => tags.has(tag)));
  if (about) reasons.push([4 + about.tags.filter((tag) => tags.has(tag)).length, say(about.name, lang)]);
  const length = piece.durationMs ?? 0;
  if (film.durationMs >= 6000 && Math.abs(length - film.durationMs) <= Math.max(1500, film.durationMs * 0.08)) reasons.push([4, say(WHY.same, lang).replace('{s}', String(Math.round(length / 1000)))]);
  if (film.talks && (piece.energy ?? 3) <= 2 && (tags.has('calm') || tags.has('background') || tags.has('ambient'))) reasons.push([3, say(WHY.quiet, lang)]);
  if (film.shotMs && film.shotMs < 1700 && (piece.bpm ?? 0) >= 118 && (piece.energy ?? 0) >= 3) reasons.push([3, say(WHY.fast, lang)]);
  if (film.shotMs >= 5500 && piece.bpm && piece.bpm < 85) reasons.push([2, say(WHY.slow, lang)]);
  if (!reasons.length) return null;
  reasons.sort((a, b) => b[0] - a[0]);
  /* one that stops long before the film does is behind one that carries it to its end */
  const short = film.durationMs >= 6000 && length < film.durationMs * 0.7 ? 2 : 0;
  const joined = lang === 'zh-CN' ? '，' : lang === 'ja' ? '、' : ', ';
  return { score: reasons.reduce((sum, [score]) => sum + score, 0) - short, why: reasons.slice(0, 2).map(([, said]) => said).join(joined) };
}

/** The pieces that go with a film best, at most `most`, no two of one name's making next to each other. */
export function fitting<T>(songs: readonly T[], pieceOf: (song: T) => Piece, film: FilmFacts, lang: Language, most: number): { song: T; why: string }[] {
  const found = songs.flatMap((song, at) => { const fit = fitOf(pieceOf(song), film, lang); return fit && fit.score >= 4 ? [{ song, at, ...fit }] : []; }).sort((a, b) => b.score - a.score || a.at - b.at);
  const seen = new Map<string, number>();
  const picked: { song: T; why: string }[] = [];
  /* not a row of the same reason: at most two that say the same thing */
  for (const { song, why } of found) {
    const said = seen.get(why) ?? 0;
    if (said >= 2) continue;
    seen.set(why, said + 1);
    picked.push({ song, why });
    if (picked.length === most) return picked;
  }
  for (const { song, why } of found) { if (picked.length === most) break; if (!picked.some((one) => one.song === song)) picked.push({ song, why }); }
  return picked;
}

/** The looks a film's pictures go in, by what its name says it is about: those made most for that first, at most `most`. */
export function looksFitting<T>(looks: readonly T[], tagsOf: (look: T) => readonly string[] | undefined, name: string, most: number): T[] {
  const about = ABOUT.find((one) => one.looks && one.words.test(name))?.looks;
  if (!about) return [];
  /* what comes first in the list says it best */
  const score = (look: T) => { const tags = tagsOf(look) ?? []; return about.reduce((sum, tag, at) => sum + (tags.includes(tag) ? about.length - at + 1 : 0), 0); };
  return looks.map((look, at) => ({ look, at, score: score(look) })).filter((one) => one.score).sort((a, b) => b.score - a.score || a.at - b.at).slice(0, most).map((one) => one.look);
}

interface Clip { src?: unknown; at?: unknown; speed?: unknown; name?: unknown }
const SOUND = /\.(mp3|m4a|wav|aac|flac|ogg|aiff?)([?#]|$)/i;
const PICTURE = /\.(mp4|mov|m4v|webm|mkv|jpe?g|png|webp|avif|heic|gif)([?#]|$)/i;
const PART = /#t=([\d.]*),([\d.]+)/;
/**
 * What a film's own document says of it (film.html, as Studio reads it: tracks of clips one after the other, a clip's
 * `at` in seconds when it does not follow the one before it, the part it plays in its address). A clip that says no
 * part plays its whole file, whose length is not known here: the film's length is then not told rather than guessed.
 */
export function factsOf(name: string, doc: unknown): FilmFacts {
  const tracks = (doc as { tracks?: { clips?: Clip[] }[] } | null)?.tracks;
  let end = 0;
  let known = true;
  let talks = false;
  const shots: number[] = [];
  for (const track of Array.isArray(tracks) ? tracks : []) {
    let now = 0;
    for (const clip of Array.isArray(track?.clips) ? track.clips : []) {
      const src = String(clip.src ?? '');
      const part = PART.exec(src);
      const long = part ? Math.max(0, Number(part[2]) - (Number(part[1]) || 0)) / (Number(clip.speed) || 1) : null;
      if (typeof clip.at === 'number') now = clip.at;
      if (long === null) known = known && SOUND.test(src); else { now += long; end = Math.max(end, now); if (PICTURE.test(src)) shots.push(long); }
      /* a voice made for it, a recording of someone: by the folder and the name the agent and the editor give them */
      if (SOUND.test(src) && /(^|\/)(vo|voice|voices|narration)\/|narrat|旁白|配音|speech|recording|录音/i.test(`${src} ${clip.name ?? ''}`)) talks = true;
    }
  }
  return { name, durationMs: known ? Math.round(end * 1000) : 0, shotMs: shots.length > 1 ? Math.round(shots.reduce((sum, long) => sum + long, 0) / shots.length * 1000) : 0, talks };
}

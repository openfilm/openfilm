/**
 * How each kind of the library's things is parted on its page: by what one looks for (a mood for music, a use for a
 * sound, a moment for a title), not by which pack a thing came in. A part is what things are tagged with; a thing may
 * be in several, and one in none is among the others (`other`), so nothing of a kind is ever out of reach.
 *
 * The names are the words shown over a part, on its button, beside a thing's name, and what the search finds it by.
 */
import type { Language } from '../i18n';
import type { LibraryItem } from './library';
import { FIRST } from './library-first.ts';
import { STICKER_NAMES as NAMES } from './library-sticker-names.ts';

/** One word in every language of the app: English, Chinese, Japanese, Korean, Spanish. */
type Names = readonly [en: string, zh: string, ja: string, ko: string, es: string];
const LANGUAGES: readonly Language[] = ['en', 'zh-CN', 'ja', 'ko', 'es'];
export const nameIn = (names: Names, lang: Language): string => names[Math.max(0, LANGUAGES.indexOf(lang))]!;

export interface Part { id: string; name: Names; has: (item: Parted) => boolean }
type Parted = Pick<LibraryItem, 'cat' | 'kind' | 'tags' | 'group'> & Partial<Pick<LibraryItem, 'cid'>>;
export type PartedKind = 'music' | 'sound' | 'sticker' | 'effect' | 'transition' | 'filter' | 'text' | 'template';

const tagged = (words: string) => { const wanted = new Set(words.split(' ')); return (item: Parted) => (item.tags ?? []).some((tag) => wanted.has(tag)); };
const part = (id: string, name: Names, has: string | Part['has']): Part => ({ id, name, has: typeof has === 'string' ? tagged(has) : has });
/* a sticker's tags say what it is in one or more words (`two-hearts`): each of them counts */
const named = (words: string) => { const wanted = new Set(words.split(' ')); return (item: Parted) => (item.tags ?? []).some((tag) => tag.split('-').some((word) => wanted.has(word))); };
/* and where they say too little, or a word too much, by its whole name: `mouse` is the animal, `computer-mouse` is not */
const nameOf = (item: Parted) => (item.cid ?? '').split('/').at(-1)!.replace(/^emoji-/, '');
const called = (names: string) => { const wanted = new Set(names.trim().split(/\s+/)); return (item: Parted) => wanted.has(nameOf(item)); };
const either = (...ways: ((item: Parted) => boolean)[]) => (item: Parted) => ways.some((has) => has(item));
const page = (words: string) => { const has = tagged(words); return (item: Parted) => item.kind === 'page' && has(item); };

/* what points something out: an arrow, a ring drawn round it, a button to press; a heart with an arrow is a heart */
const pointing = tagged('handdrawn ui explainer hud arrow mark check geometric');
const drawnOn = (item: Parted) => pointing(item) && !(item.tags ?? []).includes('heart');

/** The part of what no part has. */
export const OTHERS = 'other';
export const OTHER: Names = ['Other', '其他', 'その他', '기타', 'Otros'];

export const PARTS: Readonly<Record<PartedKind, readonly Part[]>> = {
  music: [
    part('warm', ['Warm', '温暖', 'あたたかい', '따뜻한', 'Cálida'], 'warm folk morning romantic guitar'),
    part('light', ['Light and playful', '轻快俏皮', '軽快', '경쾌한', 'Ligera'], 'playful kids happy uplifting ukulele pop upbeat energetic silly comedy'),
    part('calm', ['Calm', '舒缓', '穏やか', '잔잔한', 'Tranquila'], 'calm ambient meditation dreamy'),
    part('emotional', ['Emotional', '抒情', '感動的', '감성적인', 'Emotiva'], 'emotional sad piano nostalgic'),
    part('lofi', ['Lo-fi and jazz', 'Lo-fi 爵士', 'Lo-fi・ジャズ', '로파이·재즈', 'Lo-fi y jazz'], 'lofi jazz funk bass'),
    part('film', ['Cinematic', '电影大片', '映画風', '영화 같은', 'De cine'], 'cinematic epic trailer orchestra action wonder'),
    part('tense', ['Tense', '悬疑紧张', '緊張感', '긴장감', 'Tensa'], 'tense mysterious dark heartbeat horror tension'),
    part('business', ['Business and tech', '商务科技', 'ビジネス・テック', '비즈니스·테크', 'Empresa y tecnología'], 'corporate tech explainer news focused documentary'),
    part('electronic', ['Electronic', '电子', 'エレクトロ', '일렉트로닉', 'Electrónica'], 'electronic synth chiptune drums'),
    part('chinese', ['Chinese', '中国风', '中国風', '중국풍', 'China'], 'chinese'),
    part('opening', ['Openings and endings', '片头片尾', 'オープニング・エンディング', '오프닝·엔딩', 'Inicio y cierre'], 'intro outro logo sting'),
  ],
  sound: [
    part('transition', ['Transitions', '转场', '場面転換', '전환', 'Transiciones'], 'whoosh transition riser'),
    part('hit', ['Emphasis', '强调', '強調', '강조', 'Énfasis'], 'impact sting explosion drums drop heartbeat'),
    part('cue', ['Clicks and cues', '提示', '通知・クリック', '알림·클릭', 'Avisos'], 'ui click chime bells tech tech-sound success error social magic bubble-pop typing camera countdown clock message ding beep tap pluck'),
    part('life', ['Everyday', '生活', '生活音', '생활', 'Vida diaria'], 'foley paper door footsteps cash cooking kids shopping cork'),
    part('nature', ['Nature', '自然', '自然', '자연', 'Naturaleza'], 'nature water weather wind animals rain'),
    part('place', ['Places', '环境', '環境音', '공간', 'Lugares'], 'ambience crowd city vehicle night world space'),
    part('fun', ['Funny', '搞笑', 'コミカル', '재미', 'Divertidos'], 'cartoon playful comedy chiptune glitch funny'),
  ],
  sticker: [
    part('face', ['Faces', '表情', '顔', '표정', 'Caras'], either(named('face smile eyes mouth'), called(NAMES.face))),
    part('hand', ['Hands', '手势', '手', '손짓', 'Manos'], either(named('hand gesture finger'), called(NAMES.hand))),
    part('mark', ['Arrows and marks', '箭头和标注', '矢印・しるし', '화살표·표시', 'Flechas y marcas'], either(drawnOn, called(NAMES.mark))),
    part('party', ['Hearts and party', '爱心和庆祝', 'ハート・お祝い', '하트·축하', 'Corazones y fiesta'], either(named('heart hearts love star celebration party flower light particles sparkle sparkles medal gift'), called(NAMES.party))),
    part('food', ['Food and drink', '吃喝', '食べ物・飲み物', '음식·음료', 'Comida y bebida'], either(named('food fruit drink sweet dessert vegetable breakfast rice'), called(NAMES.food))),
    part('animal', ['Animals', '动物', '動物', '동물', 'Animales'], either(named('cat bird fish dog animal animals bug insect sheep monkey bear'), called(NAMES.animal))),
    part('nature', ['Weather and nature', '天气和自然', '天気・自然', '날씨·자연', 'Tiempo y naturaleza'], either(named('moon sun cloud mountain water snow cold hot weather nature leaf tree plant earth globe'), called(NAMES.nature))),
    part('people', ['People', '人物', '人', '사람', 'Personas'], either(named('woman man person baby doctor running fantasy fairy-tale undead witch'), called(NAMES.people))),
    part('travel', ['Travel', '出行', '乗り物・旅', '이동·여행', 'Viajes'], either(named('car boat railway bicycle racing travel aeroplane airplane truck bus vehicle hotel building'), called(NAMES.travel))),
    part('thing', ['Things', '物品', 'もの', '물건', 'Objetos'], either(named('clock money tool clothing computer phone mail box card hat book music camera movie cinema pen lock house'), called(NAMES.thing))),
    part('play', ['Play and sport', '运动和游戏', 'スポーツ・遊び', '운동·놀이', 'Juego y deporte'], either(named('game ball sport'), called(NAMES.play))),
    part('sign', ['Signs', '符号', '記号', '기호', 'Signos'], either(named('zodiac japanese ideograph keycap religion accessibility wheelchair blind sign blood-type math input button symbol square circle'), called(NAMES.sign))),
  ],
  effect: [
    part('light', ['Light', '光', '光', '빛', 'Luz'], 'light light-leak lights blur bokeh'),
    part('particles', ['Floating', '飘落和飞舞', '舞うもの', '흩날림', 'Partículas'], 'particles fireflies embers dust confetti glitter ash'),
    part('weather', ['Weather', '天气', '天気', '날씨', 'Tiempo'], 'weather-fx rain snow weather'),
    part('film', ['Old film', '胶片和复古', 'フィルム・レトロ', '필름·레트로', 'Película antigua'], 'film retro vintage vhs'),
    part('frame', ['Frames', '画框', 'フレーム', '프레임', 'Marcos'], 'frame hud'),
    part('party', ['Celebration', '庆祝', 'お祝い', '축하', 'Celebración'], 'celebration holiday party'),
    part('comic', ['Comic', '漫画和综艺', 'コミック', '만화·예능', 'Cómic'], 'comic handdrawn'),
    part('mood', ['Mood', '情绪', '感情', '감정', 'Emoción'], 'dark heartbeat tense moody cute drama glitch'),
  ],
  transition: [
    part('soft', ['Soft', '柔和', 'やわらかい', '부드러운', 'Suaves'], 'fade blur soft dreamy black white dip'),
    part('slide', ['Slide', '推移', 'スライド', '슬라이드', 'Deslizar'], 'slide swipe quick camera'),
    part('zoom', ['Zoom and spin', '缩放和旋转', 'ズーム・回転', '확대·회전', 'Zoom y giro'], 'zoom spin'),
    part('wipe', ['Wipe and split', '擦除和分割', 'ワイプ・分割', '닦기·분할', 'Barrido y división'], 'wipe split blinds'),
    part('shapes', ['Shapes', '形状', '図形', '도형', 'Formas'], 'shapes ink geometric'),
    part('light', ['Light and film', '光影和胶片', '光・フィルム', '빛·필름', 'Luz y película'], 'light film light-leak lens-flare glow strobe rays'),
    part('strong', ['Strong', '强烈', '強い', '강렬한', 'Intensas'], 'glitch intense shake neon tense speech'),
  ],
  filter: [
    part('warm', ['Warm', '暖调', '暖色', '따뜻한 톤', 'Cálidos'], 'warm-tone golden orange sunset'),
    part('cool', ['Cool', '冷调', '寒色', '차가운 톤', 'Fríos'], 'cool-tone night teal-orange blue mint'),
    part('film', ['Film', '电影和胶片', '映画・フィルム', '영화·필름', 'Cine y película'], 'film cinematic-look cinematic blockbuster gritty'),
    part('retro', ['Retro', '复古', 'レトロ', '레트로', 'Retro'], 'nostalgic retro vintage faded'),
    part('soft', ['Soft', '柔和', 'やわらかい', '부드러운', 'Suaves'], 'soft pastel airy skin portrait'),
    part('vivid', ['Vivid and fresh', '鲜明清新', '鮮やか・爽やか', '선명·산뜻', 'Vivos y frescos'], 'vivid bright fresh clean natural saturated'),
    part('bw', ['Black and white', '黑白', '白黒', '흑백', 'Blanco y negro'], 'bw black-and-white noir'),
  ],
  text: [
    part('title', ['Titles', '标题', 'タイトル', '제목', 'Títulos'], page('title')),
    part('art', ['Styled words', '花字', '装飾文字', '꾸밈 글자', 'Letras con estilo'], (item) => item.kind === 'textstyle' && !(item.tags ?? []).includes('lowerthird')),
    part('lower', ['Names and places', '人名和地点', '名前・場所', '이름·장소', 'Nombres y lugares'], page('lowerthird map weather')),
    part('notes', ['Notes and facts', '说明和数据', '説明・データ', '설명·데이터', 'Notas y datos'], page('explainer chart arrow news speech')),
    part('fun', ['Variety show', '综艺', 'バラエティ', '예능', 'Variedades'], page('comic cute')),
    part('social', ['Follow and like', '关注和点赞', 'フォロー・いいね', '구독·좋아요', 'Seguir y me gusta'], page('social')),
    part('party', ['Holidays and offers', '节日和促销', 'お祝い・セール', '명절·할인', 'Fiestas y ofertas'], page('holiday celebration corporate countdown')),
    part('end', ['Endings', '片尾', 'エンディング', '엔딩', 'Cierres'], page('outro')),
  ],
  template: [
    part('life', ['Life', '生活', '暮らし', '일상', 'Vida'], 'vlog travel romantic nostalgic diary daily summer weekend food restaurant'),
    part('party', ['Birthdays and holidays', '生日和节日', '誕生日・行事', '생일·명절', 'Cumpleaños y fiestas'], 'celebration holiday birthday party'),
    part('open', ['Openings', '片头', 'オープニング', '오프닝', 'Aperturas'], 'cinematic-look logo opener trailer'),
    part('sell', ['Products and shops', '产品和门店', '商品・お店', '상품·매장', 'Productos y tiendas'], 'product launch promo ad corporate event announcement countdown'),
    part('tell', ['Explain and share', '知识和分享', '解説・共有', '지식·공유', 'Explicar y compartir'], 'explainer tutorial how-to steps ranking list quote review news focused social'),
  ],
};

/* a sound that came without a tag that says so is placed by the words of its own name (`firearm-gun-3`, `quiet-office-hum`) */
const HEARD: readonly (readonly [part: string, words: ReadonlySet<string>])[] = Object.entries({
  transition: 'whoosh swish swoosh sweep zip riser rush airy wipe scrub',
  hit: 'hit kick firearm gun drop horn tension stamp thunk slam crack collapse rubble clash fist rumble boom heartbeat',
  cue: 'click button camera shutter bell bubble confirm beacon tock woodblock clink snap typing tick ding buzz notify pop zap',
  life: 'cash register stove lamp',
  nature: 'fire rain wind',
  place: 'ambience room hum office corridor interior cave hall hush drone cabin quiet',
  fun: 'glitch famous',
}).map(([part, words]) => [part, new Set(words.split(' '))] as const);

/** The parts a thing is in, the first the one it is named by; none: it is among the others. */
export function partsOf(item: Parted): Part[] {
  const parts = PARTS[item.cat as PartedKind] ?? [];
  const by = parts.filter((one) => one.has(item));
  if (by.length || item.cat !== 'sound' || !item.cid) return by;
  const words = nameOf(item).split('-');
  const heard = HEARD.filter(([, said]) => words.some((word) => said.has(word))).map(([id]) => id);
  return parts.filter((one) => heard.includes(one.id));
}

export interface Shelf<T> { id: string; name: string; things: T[] }
/** As many stickers as stand beside each other; fewer are no row. */
const A_ROW = 12;
/**
 * Things of one kind by its parts, in the order of the parts; those in none last. Each shelf is whole: a song that is
 * warm and calm is on both. Of songs and sounds, those chosen for the part stand first (lib/library-first), then the ones
 * that are in the fewest parts, which are the plainest cases of it; everything else keeps the catalogue's order.
 */
export function shelved<T>(kind: PartedKind, things: readonly T[], itemOf: (thing: T) => Parted, lang: Language): Shelf<T>[] {
  const shelves = new Map<string, T[]>(PARTS[kind].map((one) => [one.id, []]));
  const others: T[] = [];
  const many = new Map<T, number>();
  for (const thing of things) {
    const parts = partsOf(itemOf(thing));
    many.set(thing, parts.length);
    if (!parts.length) others.push(thing);
    for (const one of parts) shelves.get(one.id)!.push(thing);
  }
  const first = FIRST[kind];
  if (first) {
    for (const [id, list] of shelves) {
      const chosen = new Map((first[id] ?? []).map((cid, at) => [cid, at]));
      const at = (thing: T) => chosen.get(itemOf(thing).cid ?? '') ?? chosen.size + many.get(thing)!;
      list.sort((a, b) => at(a) - at(b));
    }
  }
  /* what was drawn for films stands on a ground of its own: a row of it is a shelf, one or two at the head of the emoji a slip */
  if (kind === 'sticker') {
    for (const [id, list] of shelves) {
      const drawn = new Set(list.filter((thing) => itemOf(thing).group === 'openfilm/stickers'));
      if (drawn.size < A_ROW) shelves.set(id, [...list.filter((thing) => !drawn.has(thing)), ...drawn]);
    }
  }
  return [
    ...PARTS[kind].flatMap((one) => { const list = shelves.get(one.id)!; return list.length ? [{ id: one.id, name: nameIn(one.name, lang), things: list }] : []; }),
    ...(others.length ? [{ id: OTHERS, name: nameIn(OTHER, lang), things: others }] : []),
  ];
}
/**
 * The first `most` of each shelf, none of them on two: a page that shows some of everything shows nothing twice. A thing
 * a later shelf could not do without is left to it, so rain is under Weather and not used up by Floating, and each row is
 * full where it can be.
 */
export function firstOfEach<T>(shelves: readonly Shelf<T>[], most: number): { shelf: Shelf<T>; shown: T[] }[] {
  const on = new Map<T, string[]>();
  for (const { id, things } of shelves) for (const thing of things) { const ids = on.get(thing); if (ids) ids.push(id); else on.set(thing, [id]); }
  /* how many of each are on no row yet */
  const left = new Map(shelves.map(({ id, things }) => [id, things.length]));
  const seen = new Set<T>();
  return shelves.map((shelf) => {
    left.delete(shelf.id);
    const shown = new Set<T>();
    const take = (thing: T) => { seen.add(thing); shown.add(thing); for (const id of on.get(thing)!) if (left.has(id)) left.set(id, left.get(id)! - 1); };
    const needed = (thing: T) => on.get(thing)!.some((id) => (left.get(id) ?? Infinity) <= most);
    for (const thing of shelf.things) { if (shown.size === most) break; if (!seen.has(thing) && !needed(thing)) take(thing); }
    for (const thing of shelf.things) { if (shown.size === most) break; if (!seen.has(thing)) take(thing); }
    return { shelf, shown: shelf.things.filter((thing) => shown.has(thing)) };
  }).filter((one) => one.shown.length);
}

/** Every word a thing's parts are called by, in every language: what a search for a feeling finds. */
export const partWords = (item: Parted): string => partsOf(item).flatMap((one) => one.name).join(' ').toLowerCase();

/** A piece's beats a minute, when they were counted. */
export const bpmOf = (item: object): number | undefined => (item as { bpm?: number }).bpm;
/** How fast a piece is, by its beats a minute: slow under 85, fast from 118. */
export type Pace = 'slow' | 'middle' | 'fast';
export const paceOf = (bpm: number): Pace => (bpm < 85 ? 'slow' : bpm < 118 ? 'middle' : 'fast');
/** How long, by what it is for: a sting, thirty seconds of a clip, a whole film's. */
export type Length = 'short' | 'half' | 'long';
export const lengthOf = (ms: number): Length => (ms <= 15_500 ? 'short' : ms <= 36_000 ? 'half' : 'long');

type Song = Parted & { id: string; bpm?: number; energy?: number };
/** What two pieces have in common: the parts and the tags both are in, less how far apart their beats are. */
export function likeness(a: Song, b: Song): number {
  const parts = new Set(partsOf(a).map((one) => one.id));
  const tags = new Set(a.tags ?? []);
  const shared = (b.tags ?? []).filter((tag) => tags.has(tag)).length;
  return partsOf(b).filter((one) => parts.has(one.id)).length * 2 + shared * 2 - (a.bpm && b.bpm ? Math.abs(a.bpm - b.bpm) / 24 : 1);
}
/** The pieces most like one, itself first. */
export function alikeOf<T>(one: T, all: readonly T[], itemOf: (thing: T) => Song, most = 24): T[] {
  const from = itemOf(one);
  return [one, ...all.filter((thing) => itemOf(thing).id !== from.id).map((thing) => ({ thing, score: likeness(from, itemOf(thing)) })).filter(({ score }) => score > 1)
    .sort((a, b) => b.score - a.score).slice(0, most).map(({ thing }) => thing)];
}

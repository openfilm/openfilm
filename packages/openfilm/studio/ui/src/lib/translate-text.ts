/**
 * Plain helpers for translating the Community's words, with no page or network: which language a text is in (told
 * on this computer, by its script and its commonest words, never by a model), a key that names a text for the
 * translations kept, and the batches the words are asked in (a small first one, so what is on screen first comes
 * back first).
 *
 *   textLanguage('Which model did you use for the haze?')   // 'en'
 *   inLanguage('雾气用的是哪个模型？', 'zh-CN')                 // 'same': nothing to translate
 *   inLanguage('Bonjour à tous', 'de')                      // 'other'
 *   translationBatches(['…', '…'])                          // [[0], [1, 2, 3], …]: indexes, in order
 */

/** Scripts told apart; 'other' for the rest. */
export type Script = 'han' | 'kana' | 'hangul' | 'latin' | 'cyrillic' | 'arabic' | 'hebrew' | 'thai' | 'devanagari' | 'greek' | 'bengali' | 'tamil' | 'telugu' | 'other';

const SCRIPTS: ReadonlyArray<[Script, RegExp]> = [
  ['han', /\p{Script=Han}/u], ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u], ['hangul', /\p{Script=Hangul}/u],
  ['latin', /\p{Script=Latin}/u], ['cyrillic', /\p{Script=Cyrillic}/u], ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u], ['thai', /\p{Script=Thai}/u], ['devanagari', /\p{Script=Devanagari}/u],
  ['greek', /\p{Script=Greek}/u], ['bengali', /\p{Script=Bengali}/u], ['tamil', /\p{Script=Tamil}/u], ['telugu', /\p{Script=Telugu}/u],
];
/* a character of these is about a word; a Latin word is about five letters */
const WIDE: ReadonlySet<Script> = new Set(['han', 'kana', 'hangul']);

/** The words a reader reads: no links, code, mentions, Markdown marks or pictures. */
function wordsOf(text: string): string {
  return text
    .replace(/```[\s\S]*?```|`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+|www\.\S+/g, ' ')
    .replace(/(^|\s)@[\w.-]+/g, ' ');
}

/** How many letters of each script a text has, a wide character counted as 2.5 (about a word). */
function scriptCounts(words: string): Map<Script, number> {
  const counts = new Map<Script, number>();
  for (const ch of words) {
    if (!/\p{L}/u.test(ch)) continue;
    const script = SCRIPTS.find(([, re]) => re.test(ch))?.[0] ?? 'other';
    counts.set(script, (counts.get(script) ?? 0) + (WIDE.has(script) ? 2.5 : 1));
  }
  return counts;
}

/* the commonest small words of the languages written in Latin letters most */
const COMMON: Readonly<Record<string, readonly string[]>> = {
  en: ['the', 'and', 'is', 'are', 'to', 'of', 'it', 'you', 'this', 'that', 'for', 'with', 'was', 'have', 'not', 'but', 'what', 'how', 'can', 'my', 'i', 'in', 'on', 'be', 'do', 'just', 'so', 'your', 'did', 'love', 'great', 'thanks', 'nice', 'very', 'from', 'will', 'there', 'they', 'which', 'would', 'about', 'like'],
  es: ['el', 'la', 'los', 'las', 'de', 'que', 'y', 'en', 'un', 'una', 'es', 'por', 'para', 'con', 'no', 'lo', 'se', 'del', 'al', 'como', 'pero', 'más', 'muy', 'está', 'este', 'esta', 'gracias', 'hola', 'yo', 'mi', 'qué', 'cómo', 'bien', 'todo'],
  fr: ['le', 'la', 'les', 'de', 'des', 'et', 'est', 'un', 'une', 'que', 'pour', 'dans', 'pas', 'ce', 'je', 'vous', 'avec', 'sur', 'qui', 'au', 'du', 'très', 'mais', 'merci', 'bonjour', 'tout', 'tous', 'il', 'elle', 'nous', 'cette', 'sont', 'ça', 'à'],
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'du', 'ein', 'eine', 'zu', 'mit', 'auf', 'für', 'es', 'den', 'dem', 'sie', 'wir', 'auch', 'sehr', 'aber', 'wie', 'danke', 'hallo', 'gut', 'was', 'mein', 'sind', 'hat', 'noch'],
  pt: ['o', 'os', 'as', 'de', 'que', 'e', 'é', 'um', 'uma', 'para', 'com', 'não', 'do', 'da', 'em', 'no', 'na', 'por', 'mais', 'muito', 'mas', 'você', 'isso', 'obrigado', 'obrigada', 'olá', 'eu', 'meu', 'como', 'está', 'bem'],
  it: ['il', 'di', 'che', 'e', 'è', 'un', 'una', 'per', 'non', 'con', 'del', 'della', 'sono', 'ho', 'mi', 'ma', 'anche', 'molto', 'questo', 'come', 'grazie', 'ciao', 'io', 'lo', 'gli', 'bello', 'bella'],
  nl: ['de', 'het', 'een', 'en', 'van', 'is', 'niet', 'dat', 'ik', 'je', 'met', 'op', 'voor', 'zijn', 'maar', 'ook', 'wat', 'heel', 'mooi', 'bedankt', 'hoe'],
  id: ['yang', 'dan', 'di', 'ini', 'itu', 'dengan', 'untuk', 'tidak', 'ada', 'saya', 'kamu', 'juga', 'bisa', 'dari', 'akan', 'sangat', 'bagus', 'terima', 'kasih', 'apa', 'aku'],
  vi: ['của', 'và', 'là', 'có', 'không', 'này', 'được', 'cho', 'một', 'những', 'với', 'người', 'rất', 'đẹp', 'cảm', 'ơn', 'bạn', 'tôi', 'làm', 'thế', 'nào'],
  tr: ['ve', 'bir', 'bu', 'da', 'de', 'için', 'çok', 'ne', 'ile', 'ama', 'gibi', 'daha', 'var', 'değil', 'güzel', 'teşekkürler', 'ben', 'sen', 'nasıl'],
  pl: ['i', 'w', 'na', 'się', 'nie', 'to', 'jest', 'że', 'z', 'do', 'jak', 'ale', 'co', 'tak', 'bardzo', 'dzięki', 'czy', 'mam', 'ten'],
};
const COMMON_SETS = Object.fromEntries(Object.entries(COMMON).map(([code, list]) => [code, new Set(list)])) as Record<string, ReadonlySet<string>>;
/* letters only one of them writes */
const MARKS: ReadonlyArray<[string, RegExp]> = [
  ['es', /[ñ¿¡]/u], ['de', /ß/u], ['pt', /[ãõ]/u], ['tr', /[ığş]/u], ['pl', /[ąęłśźżń]/u], ['vi', /[ơưđạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/u], ['fr', /[œ]|\b(?:c'est|j'ai|qu'il|n'est|d'un|l'on)\b/u],
];

/** A text in Latin letters: its language by its common words, or null when too short or too close to tell. */
function latinLanguage(words: string): string | null {
  const lower = words.toLowerCase();
  const tokens = lower.match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
  const score: Record<string, number> = {};
  for (const token of tokens) for (const [code, set] of Object.entries(COMMON_SETS)) if (set.has(token)) score[code] = (score[code] ?? 0) + 1;
  for (const [code, re] of MARKS) if (re.test(lower)) score[code] = (score[code] ?? 0) + 2;
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < 2) return null;
  if (second && best[1] < second[1] * 1.5 + 0.5) return null;
  return best[0];
}

/* a few characters only one way of writing Chinese uses */
const SIMPLIFIED = /[这们说个来为时会对发过还没么国学实现点头开关见问题样边让认话爱写听读买卖东车门书长马鸟鱼专业里应该觉经验视频软件]/gu;
const TRADITIONAL = /[這們說個來為時會對發過還沒麼國學實現點頭開關見問題樣邊讓認話愛寫聽讀買賣東車門書長馬鳥魚專業裡應該覺經驗視頻軟體]/gu;

/**
 * The language a text is in, as a code Studio's translate takes (`en`, `zh-CN`, `zh-TW`, `ja`…), told by its script
 * and, in Latin letters, its common words; null when it cannot be told (too short, a mix, a language not known here).
 */
export function textLanguage(text: string): string | null {
  const words = wordsOf(text);
  const counts = scriptCounts(words);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total < 3) return null;
  const [script, most] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  if (most < total * 0.6 && !(WIDE.has(script) && (counts.get('han') ?? 0) + (counts.get('kana') ?? 0) >= total * 0.6)) return null;
  const han = counts.get('han') ?? 0, kana = counts.get('kana') ?? 0;
  if (script === 'kana' || ((script === 'han') && kana > (han + kana) * 0.1)) return 'ja';
  if (script === 'han') {
    const simplified = words.match(SIMPLIFIED)?.length ?? 0, traditional = words.match(TRADITIONAL)?.length ?? 0;
    return traditional > simplified ? 'zh-TW' : 'zh-CN';
  }
  if (script === 'hangul') return 'ko';
  if (script === 'cyrillic') return /[іїєґ]/iu.test(words) ? 'uk' : 'ru';
  if (script === 'arabic') return /[ٹڈڑںے]/u.test(words) ? 'ur' : /[پچژگ]/u.test(words) ? 'fa' : 'ar';
  if (script === 'latin') return latinLanguage(words);
  return ({ hebrew: 'he', thai: 'th', devanagari: 'hi', greek: 'el', bengali: 'bn', tamil: 'ta', telugu: 'te' } as Partial<Record<Script, string>>)[script] ?? null;
}

/** The script a language is written in (`zh-CN` han, `ja` kana, `ru` cyrillic; any other Latin). */
export function scriptOfLanguage(code: string): Script {
  const base = code.split('-')[0]!.toLowerCase();
  if (base === 'zh') return 'han';
  if (base === 'ja') return 'kana';
  if (base === 'ko') return 'hangul';
  if (['ru', 'uk', 'bg', 'sr', 'mk', 'be', 'kk', 'ky', 'mn', 'tg'].includes(base)) return 'cyrillic';
  if (['ar', 'fa', 'ur', 'ps'].includes(base)) return 'arabic';
  if (['he', 'yi', 'iw'].includes(base)) return 'hebrew';
  if (base === 'th') return 'thai';
  if (['hi', 'mr', 'ne'].includes(base)) return 'devanagari';
  if (base === 'el') return 'greek';
  if (base === 'bn') return 'bengali';
  if (base === 'ta') return 'tamil';
  if (base === 'te') return 'telugu';
  return 'latin';
}

/** The same language to read: 简体 and 繁體 apart, every other by its base (as lib/translate-to sameLanguage). */
function same(a: string, b: string): boolean {
  const norm = (c: string) => (/^zh(?:-(?:cn|sg|hans).*)?$/i.test(c) ? 'zh-CN' : /^zh-(?:tw|hk|mo|hant)/i.test(c) ? 'zh-TW' : c.split('-')[0]!.toLowerCase());
  return norm(a) === norm(b);
}

/**
 * Whether a text needs translating into a language: 'same' when it is in it already, or has no words to translate
 * (a picture, an emoji, a number); 'other' when it is surely in another; 'unsure' when its letters are the target's
 * but its language cannot be told (a short line in Latin letters for a reader of German).
 */
export function inLanguage(text: string, target: string): 'same' | 'other' | 'unsure' {
  const words = wordsOf(text);
  const counts = scriptCounts(words);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total < 2) return 'same';
  const told = textLanguage(text);
  if (told) return same(told, target) ? 'same' : 'other';
  const script = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const want = scriptOfLanguage(target);
  /* Japanese is written in kana and han both; han alone with no kana is Chinese */
  if (want === 'kana') return script === 'kana' || (script === 'han' && (counts.get('kana') ?? 0) > 0) ? 'unsure' : 'other';
  return script === want ? 'unsure' : 'other';
}

/** A short name for a text, for the translations kept (its length and a 53-bit hash: cyrb53). */
export function textKey(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${text.length.toString(36)}.${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/**
 * Strings to ask for in batches, by their indexes, in order: the first small (about `first` characters, ten strings at
 * most) so the top of the page comes back in about a second, the rest about `size` characters and 30 strings each; a
 * string longer than that alone.
 */
export function translationBatches(lines: readonly string[], { first = 1200, size = 2500 }: { first?: number; size?: number } = {}): number[][] {
  const out: number[][] = [];
  let batch: number[] = [], chars = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const length = lines[i]!.length;
    const most = out.length ? size : first, count = out.length ? 30 : 10;
    if (batch.length && (chars + length > most || batch.length >= count)) { out.push(batch); batch = []; chars = 0; }
    batch.push(i);
    chars += length;
  }
  if (batch.length) out.push(batch);
  return out;
}

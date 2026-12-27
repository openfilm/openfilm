/**
 * How a voice sounds and what it is for, in the person's language. Its service says it in English (or, Doubao's, in
 * Chinese), in as many words as it likes; what is shown is a short list everyone knows: warm, deep, lively; stories,
 * lessons, chat. A word that is none of these is left out rather than shown in another language.
 */
import type { Language } from '../i18n';
import type { LibraryVoice } from './library-voices';

type Names = readonly [en: string, zh: string, ja: string, ko: string, es: string];
const LANGUAGES: readonly Language[] = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const say = (names: Names, lang: Language) => names[Math.max(0, LANGUAGES.indexOf(lang))]!;

/** How it sounds: the words a service may use for it, and the one shown. Where it speaks as people do somewhere, that first. */
const MANNERS: readonly (readonly [words: string, names: Names])[] = [
  ['粤语', ['Cantonese', '粤语', '広東語', '광둥어', 'Cantonés']],
  ['四川话', ['Sichuanese', '四川话', '四川方言', '쓰촨 방언', 'Dialecto de Sichuan']],
  ['河南话', ['Henan dialect', '河南话', '河南方言', '허난 방언', 'Dialecto de Henan']],
  ['长沙话', ['Changsha dialect', '长沙话', '長沙方言', '창사 방언', 'Dialecto de Changsha']],
  ['warm inviting welcoming heartfelt', ['Warm', '温暖', 'あたたかい', '따뜻한', 'Cálida']],
  ['gentle soft tender soothing', ['Gentle', '温柔', 'やさしい', '부드러운', 'Suave']],
  ['deep low resonant bass baritone', ['Deep', '低沉', '低め', '낮은', 'Grave']],
  ['calm serene tranquil relaxed mellow chill peaceful', ['Calm', '平静', '落ち着いた', '차분한', 'Tranquila']],
  ['energetic excited lively upbeat dynamic brisk vibrant', ['Lively', '有活力', '元気', '활기찬', 'Animada']],
  ['bright cheerful sunny happy playful', ['Bright', '明亮', '明るい', '밝은', 'Alegre']],
  ['sweet cute', ['Sweet', '甜美', 'かわいい', '귀여운', 'Dulce']],
  ['friendly amiable approachable kind casual easygoing', ['Friendly', '亲切', '親しみやすい', '친근한', 'Cercana']],
  ['confident assured authoritative bold strong', ['Confident', '自信', '自信のある', '자신감 있는', 'Segura']],
  ['steady composed grounded measured reassuring', ['Steady', '沉稳', '安定した', '안정적인', 'Firme']],
  ['professional formal polished refined serious', ['Professional', '专业', 'プロらしい', '전문적인', 'Profesional']],
  ['clear crisp articulate precise clean', ['Clear', '清晰', 'はっきり', '또렷한', 'Clara']],
  ['rich full velvety silky smooth', ['Rich', '醇厚', '豊か', '풍부한', 'Aterciopelada']],
  ['raspy husky gravelly breathy airy', ['Husky', '沙哑', 'ハスキー', '허스키한', 'Ronca']],
  ['expressive dramatic intense emotional', ['Expressive', '有感染力', '表情豊か', '표현력 있는', 'Expresiva']],
  ['wise mature', ['Mature', '成熟', '大人っぽい', '성숙한', 'Madura']],
  ['natural neutral pleasant conversational', ['Natural', '自然', '自然', '자연스러운', 'Natural']],
];
/** What it is for. */
export type VoiceUse = 'story' | 'teach' | 'chat' | 'video' | 'character' | 'ad';
export const VOICE_USES: readonly { id: VoiceUse; words: readonly string[]; name: Names }[] = [
  { id: 'story', words: ['narrative story', 'narrator', 'narration', 'storyteller', 'storytelling', 'audiobook', '有声阅读'], name: ['Stories', '讲故事', '朗読', '이야기', 'Relatos'] },
  { id: 'teach', words: ['informative educational', 'instructor', 'teacher', 'educational', 'explainer', '教学场景'], name: ['Explaining', '讲解', '解説', '해설', 'Explicar'] },
  { id: 'video', words: ['social media', '视频配音', '剪映同款', '抖音同款'], name: ['Short videos', '短视频', 'ショート動画', '짧은 영상', 'Vídeos cortos'] },
  { id: 'chat', words: ['conversational', 'casual', 'support', '客服场景', '豆包同款'], name: ['Chat', '聊天', '会話', '대화', 'Conversación'] },
  { id: 'character', words: ['characters animation', 'character', 'villain', '趣味口音', '角色扮演'], name: ['Characters', '角色', 'キャラクター', '캐릭터', 'Personajes'] },
  { id: 'ad', words: ['advertisement', 'entertainment tv', 'announcer', 'commercial', 'promo'], name: ['Ads', '广告', '広告', '광고', 'Anuncios'] },
];
export const wordOfUse = (id: VoiceUse, lang: Language): string => say(VOICE_USES.find((use) => use.id === id)!.name, lang);

/** Everything its service says of it, in one lower-case line. */
const said = new WeakMap<LibraryVoice, string>();
function wordsOf(voice: LibraryVoice): string {
  let words = said.get(voice);
  if (words === undefined) { words = ` ${[...voice.tags, voice.description ?? ''].join(' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `; said.set(voice, words); }
  return words;
}
/* told once of each voice: there are hundreds, and their list is drawn up again whenever anything it is made from comes in */
const sounds = new WeakMap<LibraryVoice, readonly Names[]>();
const has = (text: string, words: string) => words.split(' ').some((word) => text.includes(` ${word} `));
/** How it sounds, at most `most` words of it: what its tags say before what its description does. */
export function mannersOf(voice: LibraryVoice, lang: Language, most = 2): string[] {
  let found = sounds.get(voice);
  if (!found) {
    const tags = ` ${voice.tags.join(' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const all = wordsOf(voice);
    found = [...MANNERS.filter(([words]) => has(tags, words)), ...MANNERS.filter(([words]) => !has(tags, words) && has(all, words))].map(([, names]) => names);
    sounds.set(voice, found);
  }
  return found.slice(0, most).map((names) => say(names, lang));
}
/**
 * Voices in the order they are offered in: for one's own language those of a service that speaks it at home (Doubao, in
 * Chinese), the ones people know from more apps first, since who looks for 猴哥 or 悬疑解说 looks for that very voice; then
 * those their services pick out, then the most used.
 */
const atHome = (voice: LibraryVoice): number => (voice.provider === 'doubao' && voice.language?.startsWith('zh') ? 1 + voice.tags.filter((tag) => tag.endsWith('同款')).length : 0);
export const inOrder = (voices: readonly LibraryVoice[]): LibraryVoice[] => [...voices].sort((a, b) => atHome(b) - atHome(a) || Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (b.uses ?? 0) - (a.uses ?? 0));

export const usesOf = (voice: LibraryVoice): VoiceUse[] => { const all = wordsOf(voice); return VOICE_USES.filter((use) => use.words.some((word) => all.includes(` ${word} `))).map((use) => use.id); };

const spoken = new Map<string, Intl.DisplayNames>();
/** A language by its name in the person's own (`zh` → 中文). */
export function languageName(code: string, lang: Language): string {
  let names = spoken.get(lang);
  if (!names) { names = new Intl.DisplayNames([lang], { type: 'language' }); spoken.set(lang, names); }
  try { return names.of(code) ?? code; } catch { return code; }
}
/** Everything a voice is found by: its name, its service's words, and how it is shown in this language. */
export const voiceFinds = (voice: LibraryVoice, lang: Language): string => `${voice.name.toLowerCase()}${wordsOf(voice)}${mannersOf(voice, lang, 9).join(' ').toLowerCase()} ${usesOf(voice).map((use) => wordOfUse(use, lang)).join(' ').toLowerCase()} ${voice.language ? languageName(voice.language.split('-')[0]!, lang).toLowerCase() : ''}`;

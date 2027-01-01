import type { LibraryVoice } from 'openfilm/studio';
import { mimoVoices } from './locales/mimo.ts';

/** Chinese defaults are actual single-speaker IDs in the voice library, keyed by maker, not by billing route. */
export const presenters = [
  { id: 'shuyan', orientation: 'portrait', gender: 'f', style: /thoughtful|reflective|soothing|gentle|audiobook|温柔|文静|有声阅读/i,
    zh: { doubao: 'multi_female_wenrouxiaoya_v3_uranus_bigtts', elevenlabs: 'APSIkVZudNbPAwyPoeVO',
      inworld: 'Xinyi', cartesia: '6eb8965c-e295-47bd-a9e4-3eeebb3abcff' } },
  { id: 'aheng', orientation: 'portrait', gender: 'm', style: /conversational|confident|approachable|natural|casual|自然|亲和|讲解/i,
    // Inworld has two Mandarin male voices. Share Yichen's conversational voice with Zhouye.
    zh: { doubao: 'multi_male_m191_v3_uranus_bigtts', elevenlabs: 'lt7GBaCoAHWbT7JSZ5Xs',
      inworld: 'Yichen', cartesia: '653b9445-ae0c-4312-a3ce-375504cff31e' } },
  { id: 'xiaolu', orientation: 'portrait', gender: 'f', style: /friendly|sunny|soft|easygoing|bright|lifestyle|清新|邻家|阳光/i,
    zh: { doubao: 'multi_female_tuanzi_v3_uranus_bigtts', elevenlabs: '9DMBSOAnMDPiFAsz1ZGK',
      inworld: 'Xiaoyin', cartesia: '7a5d4663-88ae-47b7-808e-8f9b9ee4127b' } },
  { id: 'qiaoan', orientation: 'landscape', gender: 'f', style: /education|instruction|warm|gentle|teacher|教学|讲解/i,
    zh: { doubao: 'multi_female_zhixingnv_v3_uranus_bigtts', elevenlabs: 'r6qgCCGI7RWKXCagm158',
      inworld: 'Mei', cartesia: 'bf32f849-7bc9-4b91-8c62-954588efcc30' } },
  { id: 'chenyuan', orientation: 'landscape', gender: 'm', style: /news|anchor|broadcast|authoritative|professional|播报|新闻/i,
    zh: { doubao: 'multi_male_ruyayichen_v3_uranus_bigtts', elevenlabs: '2I36mEahS1u7ZnTKUoaB',
      inworld: 'Ming', cartesia: '51afbb31-bc56-468d-b122-4f388b7c25d9' } },
  { id: 'xiaoman', orientation: 'portrait', gender: 'f', style: /advertis|upbeat|energetic|lively|bright|sales|开朗|带货/i,
    zh: { doubao: 'multi_female_huoliyingxiao_nv_v3_uranus_bigtts', elevenlabs: 'ByhETIclHirOlWnWKhHc',
      inworld: 'Jing', cartesia: 'a53c3509-ec3f-425c-a223-977f5f7424dd' } },
  { id: 'zhouye', orientation: 'portrait', gender: 'm', style: /casual|conversational|friendly|relaxed|social media|阳光|日常/i,
    zh: { doubao: 'multi_male_yangguangqingnian_v3_uranus_bigtts', elevenlabs: '4VZIsMPtgggwNg7OXbPY',
      inworld: 'Yichen', cartesia: '16212f18-4955-4be9-a6cd-2196ce2c11d1' } },
] as const;

export type Presenter = typeof presenters[number];

const base = (language: string) => language.split(/[-_]/)[0].toLowerCase();

/** The optional local service has three built-in voices and no remote sample library. */
export function localVoices(maker: string, model: string | undefined, language: string, label: (key: string) => string): LibraryVoice[] | null {
  if (maker !== 'ditto-local' || model !== 'kokoro-zh' || base(language) !== 'zh') return null;
  return presenters.slice(0, 3).map(({ id, gender }) => ({
    provider: maker, id, name: label(id), gender, tags: [label(id + 'Role')], language: 'zh-CN',
    accent: null, description: null, age: null, sample: null,
  }));
}

/** Prefer the script over the UI locale. Keep the locale when the text gives no useful signal. */
export function scriptLanguage(text: string, fallback: string): string {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/\p{Script=Han}/u.test(text)) return 'zh';
  if (/[¿¡ñáíóú]|\b(hola|gracias|bienvenid[oa]s?|hoy|para|somos|nuestro|nuestra|vamos|mundo|este|esta|los|las|del)\b/i.test(text)) return 'es';
  if (/\b(hello|welcome|today|this|the|we|our|you|your|and|with)\b/i.test(text)) return 'en';
  return base(fallback) !== 'es' && /[a-z]{2}/.test(text) ? 'en' : base(fallback);
}

/** voiceChoices has already excluded other makers and pairs. Prefer a locally available match if a preset retires. */
export function pairedVoice(voices: readonly LibraryVoice[], presenter: Presenter, language: string): LibraryVoice | undefined {
  const lang = base(language);
  const local = voices.filter(v => base(v.language ?? '') === lang);
  const same = (local.length ? local : voices).filter(v => v.gender === presenter.gender);
  if (!same.length) return local[0] ?? voices[0];
  if (same.length === 1) return same[0];
  const preferred = (ids: Record<string, string>) => lang === 'zh' ? same.find(v => v.id === ids[v.provider]) : undefined;
  const own = preferred(presenter.zh);
  if (own) return own;

  // Preserve every surviving preset. Assign the remaining voices in cast order, reusing only after a full pass.
  const roles = presenters.filter(p => p.gender === presenter.gender);
  const reserved = new Set(roles.map(p => preferred(p.zh)));
  const everyday = same.filter(v => !/characters animation|children|角色扮演|趣味口音/i.test(v.tags.join(' ')));
  const pool = everyday.length ? everyday : same;
  const free = pool.filter(v => !reserved.has(v));
  const candidates = free.length ? free : pool;
  let available = candidates;
  for (const role of roles) {
    if (preferred(role.zh)) continue;
    const voice = available.find(v => role.style.test([v.name, v.tags, v.description].join(' '))) ?? available[0];
    if (role.id === presenter.id) return voice;
    available = available.length === 1 ? candidates : available.filter(v => v !== voice);
  }
}

type Cast = Record<Presenter['id'], string>;

// Standard Speech voice IDs from https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts
const azure: Record<string, Cast> = {
  zh: { shuyan: 'zh-CN-XiaohanNeural', aheng: 'zh-CN-YunfengNeural', xiaolu: 'zh-CN-XiaomengNeural',
    qiaoan: 'zh-CN-XiaoxiaoNeural', chenyuan: 'zh-CN-YunyangNeural', xiaoman: 'zh-CN-XiaoyiNeural', zhouye: 'zh-CN-YunxiNeural' },
  en: { shuyan: 'en-US-AriaNeural', aheng: 'en-US-DavisNeural', xiaolu: 'en-US-SaraNeural',
    qiaoan: 'en-US-AvaNeural', chenyuan: 'en-US-GuyNeural', xiaoman: 'en-US-JennyNeural', zhouye: 'en-US-AndrewNeural' },
  es: { shuyan: 'es-ES-IreneNeural', aheng: 'es-ES-DarioNeural', xiaolu: 'es-ES-EstrellaNeural',
    qiaoan: 'es-ES-ElviraNeural', chenyuan: 'es-ES-AlvaroNeural', xiaoman: 'es-ES-AbrilNeural', zhouye: 'es-ES-ArnauNeural' },
  ja: { shuyan: 'ja-JP-ShioriNeural', aheng: 'ja-JP-NaokiNeural', xiaolu: 'ja-JP-MayuNeural',
    qiaoan: 'ja-JP-NanamiNeural', chenyuan: 'ja-JP-KeitaNeural', xiaoman: 'ja-JP-AoiNeural', zhouye: 'ja-JP-DaichiNeural' },
  ko: { shuyan: 'ko-KR-SeoHyeonNeural', aheng: 'ko-KR-HyunsuNeural', xiaolu: 'ko-KR-YuJinNeural',
    qiaoan: 'ko-KR-SunHiNeural', chenyuan: 'ko-KR-InJoonNeural', xiaoman: 'ko-KR-JiMinNeural', zhouye: 'ko-KR-BongJinNeural' },
};

/** Connectors with fixed voice lists outside the library. IDs match their voice verb, including Groq's per-model list. */
export function presetVoiceId(maker: string, presenter: Presenter, language: string, model?: string): string {
  const lang = base(language);
  const id = presenter.id;
  if (maker === 'ditto-local' && model === 'kokoro-zh' && lang === 'zh') {
    // The local service exposes three speaker aliases backed by stock Kokoro voices.
    return { shuyan: 'shuyan', aheng: 'aheng', xiaolu: 'xiaolu',
      qiaoan: 'shuyan', chenyuan: 'aheng', xiaoman: 'xiaolu', zhouye: 'aheng' }[id];
  }
  if (maker === 'azure') return azure[lang]?.[id] ?? '';
  if (maker === 'google' && (!model || /^(google\/)?gemini-.*-tts$/.test(model))) {
    return { shuyan: 'Vindemiatrix', aheng: 'Achird', xiaolu: 'Aoede',
      qiaoan: 'Sulafat', chenyuan: 'Charon', xiaoman: 'Zephyr', zhouye: 'Puck' }[id];
  }
  // https://mimo.mi.com/docs/zh-CN/quick-start/usage-guide/audio/speech-synthesis-v2.5
  if (maker === 'mimo' && (!model || model.replace(/^mimo\//, '') === 'mimo-v2.5-tts')) {
    if (lang === 'zh' || lang === 'en') return mimoVoices[lang][id];
  }
  if (maker === 'groq' && lang === 'en' && model?.replace(/^groq\//, '') === 'canopylabs/orpheus-v1-english') {
    return { shuyan: 'diana', aheng: 'troy', xiaolu: 'hannah',
      qiaoan: 'diana', chenyuan: 'daniel', xiaoman: 'autumn', zhouye: 'austin' }[id];
  }
  return '';
}

// @ts-check
/** Doubao's public TTS 3.0 voice list, with the recording it links for each voice. */
import { doubaoSampleUrl } from '../doubao-samples.mjs';
import { isTts3Voice } from '../doubao-tts.mjs';

export const DOUBAO_TONES_3 = 'https://docs.volcengine.com/docs/zh/doubao-voice/voice-list-3-0-1.md';

const plain = (/** @type {string} */ value) => value.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/(?:<br\s*\/?\s*>\s*)+/gi, '；').replace(/[\u200b\ufeff*`]/g, '').replace(/\\-/g, '-').trim();

/** TTS 3.0's list names each voice's language in Chinese: a Chinese dialect (粤语, 四川话…) is Chinese. */
const LANGUAGES_3 = /** @type {const} */ ([
  [/^英语/, 'en'], [/^日语/, 'ja'], [/^韩语/, 'ko'], [/^西班牙语/, 'es'], [/^法语/, 'fr'], [/^德语/, 'de'], [/^葡萄牙语/, 'pt'],
  [/^意大利语/, 'it'], [/^俄语/, 'ru'], [/^印尼语/, 'id'], [/^泰语/, 'th'], [/^越南语/, 'vi'], [/^阿拉伯语/, 'ar'], [/^马来语/, 'ms'],
  [/^(?:中文|普通话|粤语)|话$/, 'zh'],
]);

/**
 * TTS 3.0's voice list: one table a scene, each row a voice with its recording linked (a voice in two scenes is one
 * voice). @param {string} markdown
 */
export function parseDoubaoVoices3(markdown) {
  if (!/^\ufeff?#[^\n]*3\.0[^\n]*音色列表/m.test(markdown)) throw new Error('Doubao did not return its TTS 3.0 voice list. The existing catalog was kept.');
  /**
   * @type {Map<string, { provider: 'doubao', id: string, name: string, language: string | null, gender: 'f' | 'm' | null, age: null,
   *   accent: null, description: string | null, tags: string[], sample: string | null, sampleSource: string | null, featured: false, uses: null }>}
   */
  const found = new Map();
  for (const row of markdown.split('\n')) {
    if (!row.startsWith('|')) continue;
    const raw = row.split('|').slice(1, -1);
    const [scene, name, id, languages, abilities, , special] = raw.map(plain);
    if (!id || !isTts3Voice(id) || !name) continue;
    const tags = [scene, ...(abilities ?? '').split(/[,，、；]/), ...(special ?? '').split(/[,，、；]/)].map((s) => (s ?? '').trim()).filter(Boolean);
    const known = found.get(id);
    if (known) { known.tags = [...new Set([...known.tags, ...tags])]; continue; }
    const link = raw[5]?.match(/\]\((https:[^)\s]+)\)/)?.[1];
    const source = link ? doubaoSampleUrl(link) : null;
    found.set(id, { provider: 'doubao', id, name, language: LANGUAGES_3.find(([re]) => re.test(languages ?? ''))?.[1] ?? null,
      gender: /^multi_female_/.test(id) ? /** @type {const} */ ('f') : /^multi_male_/.test(id) ? /** @type {const} */ ('m') : null,
      age: null, accent: null, description: [languages, abilities].filter(Boolean).join(' · ') || null, tags: [...new Set(tags)],
      sample: source ? `voices/doubao/${id}${source.slice(-4)}` : null, sampleSource: source, featured: false, uses: null });
  }
  if (!found.size) throw new Error('Doubao returned no TTS 3.0 voices. The existing catalog was kept.');
  return [...found.values()];
}

/** @param {typeof fetch} request @param {string} url */
async function documentation(request, url) {
  const res = await request(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Voice documentation at ${url} answered ${res.status}. The existing catalog was kept.`);
  return res.text();
}

/** Only a confirmed miss can lead to synthesis. Retry transient CDN errors during a refresh.
 * @param {typeof fetch} request @param {string} url */
async function hasSample(request, url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await request(url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15_000) });
      if (res.status === 404 || res.status === 410) return false;
      if (res.ok && /^audio\//i.test(res.headers.get('content-type') ?? '')) return true;
      throw new Error(`Sample returned ${res.status} (${res.headers.get('content-type') ?? 'no content type'}).`);
    } catch (cause) {
      if (attempt === 2) throw new Error(`Could not check ${url}. The existing catalog was kept.`, { cause });
      await new Promise((done) => setTimeout(done, 500 * 2 ** attempt));
    }
  }
}

/**
 * TTS 3.0's voices as its public list has them now, without credentials: a recording is kept only where it answers.
 * @param {typeof fetch} [request]
 */
export async function doubaoVoices(request = fetch) {
  const voices = parseDoubaoVoices3(await documentation(request, DOUBAO_TONES_3));
  let next = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (next < voices.length) {
      const voice = voices[next++];
      if (voice.sampleSource && await hasSample(request, voice.sampleSource)) continue;
      voice.sample = null;
      voice.sampleSource = null;
    }
  }));
  return voices;
}

// @ts-check
/**
 * Pexels with the person's own key (free): photos and video clips found on the web. REST API (https://www.pexels.com/api/documentation/),
 * key as the `Authorization` header. A search answers with each photo's sizes on Pexels' servers; the large one
 * (`src.large2x`, about 1880 px wide) is downloaded here. Pexels asks that its photographers be credited: each picture
 * says who took it and its page.
 */
import { call, clamp, foundClips, foundPictures, landing, needed, number, service, serviceUrl, text } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'Pexels';
/** what it finds */
const MODELS = { 'image-search': [{ id: 'photos', name: 'Photos' }], 'video-search': [{ id: 'videos', name: 'Videos' }] };
/** the width of a clip downloaded: the one nearest it, Full HD; of one looked at first, a small one */
const CLIP_WIDTH = 1920;
const PREVIEW_WIDTH = 640;
/** the languages it searches in, by ours */
const LOCALES = /** @type {Record<string, string>} */ ({ 'zh-CN': 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', es: 'es-ES' });

/** @type {Provider} */
const definition = {
  id: 'pexels',
  name: NAME,
  env: 'PEXELS_API_KEY',
  key: { hosts: ['api.pexels.com'], urls: ['OPENFILM_PEXELS_URL'] },
  keysUrl: 'https://www.pexels.com/api/',
  /* free: its API page is where its limits are */
  billingUrl: 'https://www.pexels.com/api/',
  pricingUrl: 'https://www.pexels.com/api/',
  verbs: ['image-search', 'video-search'],
  models: MODELS,
  async run(verb, args, ctx) {
    const video = verb === 'video-search';
    if (!video && verb !== 'image-search') throw new Error(`${NAME} does not do ${verb}.`);
    const prompt = needed(args, 'prompt');
    landing(video ? 'video' : 'image', args.out, video ? 'mp4' : 'jpg');
    const orientation = video ? text(args.orientation) : '';
    /* one looked at and picked; else a few more than asked, so one that cannot be downloaded has a stand-in */
    const pick = encodeURIComponent(text(args.pick));
    const query = new URLSearchParams({ query: prompt, per_page: String(clamp(Math.round(number(args.n) ?? 1) + 2, 1, 80)), ...(orientation ? { orientation } : {}) });
    const body = await asked(pick ? (video ? `videos/videos/${pick}` : `photos/${pick}`) : `${video ? 'videos/' : ''}search?${query}`, ctx);
    const found = pick ? [body] : video ? body?.videos : body?.photos;
    const listed = Array.isArray(found) ? found : [];
    if (video) return foundClips({ service: NAME, provider: 'pexels', args, hits: listed.flatMap(clip), notes: [] }, ctx);
    return foundPictures({ service: NAME, provider: 'pexels', args, hits: listed.flatMap(photo), notes: [] }, ctx);
  },
  async look(verb, { prompt, page, n, language }, ctx) {
    const video = verb === 'video-search';
    const query = new URLSearchParams({ query: prompt, per_page: String(clamp(n, 1, 80)), page: String(page), ...(LOCALES[language] ? { locale: LOCALES[language] } : {}) });
    const body = await asked(`${video ? 'videos/' : ''}search?${query}`, ctx);
    const listed = Array.isArray(video ? body?.videos : body?.photos) ? (video ? body.videos : body.photos) : [];
    return { more: Boolean(text(body?.next_page)), finds: listed.flatMap((/** @type {any} */ one) => (video ? clip(one) : photo(one)).map(({ url, ...said }) => {
      if (!video) return { ...said, preview: url, pick: String(one.id), title: text(one.alt), thumb: text(one.src?.large) || text(one.src?.medium), dur: null, w: number(one.width) ?? null, h: number(one.height) ?? null };
      const small = fileOf(one, PREVIEW_WIDTH);
      /* its page's address is all that names it: …/video/waves-on-the-shore-1234/ */
      const title = said.page.split('/').filter(Boolean).at(-1)?.replace(/-?\d+$/, '').replace(/-/g, ' ') ?? '';
      return { ...said, pick: String(one.id), title, thumb: text(one.image), ...(small ? { preview: text(small.link) } : {}) };
    })) };
  },
};

/** What Pexels answers at one of its addresses. @param {string} at @param {RunContext} ctx @returns {Promise<any>} */
const asked = async (at, ctx) => (await call(NAME, `${serviceUrl('PEXELS', 'https://api.pexels.com')}/v1/${at}`, { headers: { authorization: '{key}' } }, ctx)).json();

/** A photo: its large file, its page and who took it; none when it has no file. @param {any} p */
function photo(p) {
  const url = text(p?.src?.large2x) || text(p?.src?.original);
  return url ? [{ url, page: text(p.url), credit: `Photo by ${text(p.photographer) || 'unknown'} on Pexels` }] : [];
}

/** A clip's MP4 nearest a width. @param {any} v @param {number} width */
const fileOf = (v, width) => (Array.isArray(v?.video_files) ? v.video_files : []).filter((/** @type {any} */ f) => text(f?.link) && /mp4/.test(text(f.file_type)) && f.width > 0)
  .sort((/** @type {any} */ a, /** @type {any} */ b) => Math.abs(a.width - width) - Math.abs(b.width - width))[0];

/** A clip: its MP4 nearest Full HD, its page, who made it, how long it is and how large. @param {any} v */
function clip(v) {
  const file = fileOf(v, CLIP_WIDTH);
  return file ? [{ url: text(file.link), page: text(v.url), credit: `Video by ${text(v.user?.name) || 'unknown'} on Pexels`,
    dur: Number(v.duration) > 0 ? Number(v.duration) : null, w: file.width, h: file.height > 0 ? file.height : null }] : [];
}

export default service(definition);

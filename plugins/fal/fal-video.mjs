// @ts-check
/**
 * Eight video models fal runs that OpenRouter lists too: Wan 3.0, HappyWan, Muse Video 2, MiniMax Hailuo 3 and 3 Max,
 * HeyGen Video, TBC mischief 1 and Grok Imagine Video 1.5 Lite. Each has its own endpoints at fal (from a prompt, from
 * frames, from references), named by OpenRouter's id. OpenFilm's service runs each where it costs less.
 */
import { list, needed, text } from 'openfilm/service';

const wide = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
const hd = ['480p', '720p', '1080p'];
/** @typedef {import('openfilm/service').ModelSpec & {ratios:string[],sizes:string[],defaultResolution:string,refs:number,clip?:number|false,voice?:number|false}} VideoSpec */
/** @type {VideoSpec} */
const h3 = { ratios: wide, seconds: [5, 15], frames: true, sizes: ['2K'], defaultResolution: '2K', refs: 9, clip: 3, voice: 3, voiceNeedsVisual: true };
/** `linked`: takes a picture only by an http(s) address, never inside the request (asked of fal for all eight, 2026-12-22).
 * @type {Array<{id:string,name:string,base:string,spec:VideoSpec,linked?:true}>} */
export const videoRoutes = [
  { id: 'alibaba/wan-3.0', name: 'Wan 3.0', base: 'alibaba/wan-3.0', spec: { ratios: wide.slice(1), seconds: [2,30], frames: true, sizes: hd, defaultResolution: '720p', refs: 10, clip: 5, voice: 5 } },
  { id: 'alibaba/happywan', name: 'HappyWan', base: 'alibaba/happy-wan', spec: { ratios: wide, seconds: [2,45], frames: true, sizes: hd, defaultResolution: '720p', refs: 50, clip: 10, voice: 10 } },
  { id: 'meta/muse-video-2', name: 'Muse Video 2', base: 'meta/muse-video-2', spec: { ratios: wide, seconds: [4,30], frames: false, sizes: ['720p'], defaultResolution: '720p', refs: 20, clip: 5, voice: 5 } },
  { id: 'minimax/hailuo-3', name: 'MiniMax Hailuo 3', base: 'minimax/h3', spec: h3 },
  { id: 'minimax/hailuo-3-max', name: 'MiniMax Hailuo 3 Max', base: 'minimax/h3-max', spec: { ...h3, refs: 0, clip: false, voice: false, sizes: ['480p','768p'], defaultResolution: '768p' } },
  { id: 'heygen/heygen-video-1', name: 'HeyGen Video', base: 'heygen/heygen-video', spec: { ...h3, frames: 'first', sizes: ['480p','768p','1080p','2K'], defaultResolution: '768p' } },
  { id: 'tbc/mischief-1', name: 'TBC mischief 1', base: 'tbc/mischief-1', linked: true, spec: { ratios: ['16:9'], only: [3,5], frames: 'first-required', sizes: ['480p','720p'], defaultResolution: '720p', refs: 0 } },
  { id: 'x-ai/grok-imagine-video-1.5-lite', name: 'Grok Imagine Video 1.5 Lite', base: 'xai/grok-imagine-video/v1.5/lite', spec: { ratios: [...wide.slice(1),'3:2','2:3'], seconds: [1,15], frames: 'first', sizes: hd, defaultResolution: '720p', refs: 0 } },
];

/** Each size's lines of picture, to find the nearest a model makes. No 360p: none here makes it, and the service has no price for it. */
const LINES = /** @type {Record<string, number>} */ ({ '480p': 480, '720p': 720, '768p': 768, '1080p': 1080, '2K': 1440, '4K': 2160 });
const TALL = ['9:21', '2:3', '3:4', '9:16'];

/** The nearest of `made` to `want`, the larger on a tie.
 * @template T @param {T[]} made @param {number} want @param {(one: T) => number} of @returns {T} */
const nearest = (made, want, of) => made.reduce((best, one) => {
  const d = Math.abs(of(one) - want), b = Math.abs(of(best) - want);
  return d < b || (d === b && of(one) > of(best)) ? one : best;
});

/** Build the same input for an estimate or a submission. Resolve paths only after checking all options.
 * What a model does not make as asked becomes the nearest it does, and a first frame beside a recording or a clip one of
 * its reference pictures, as plugins/openrouter does for the same models and as the service prices them; `said` tells it.
 * Anything else the model does not take is refused by the option's name: OpenFilm's service passes the words on.
 * @param {string} id @param {Record<string,unknown>} args @param {(path:string)=>Promise<string>} url */
export async function planVideo(id, args, url) {
  const route = videoRoutes.find(r => r.id === id);
  if (!route) throw new Error('Unknown fal video model.');
  const { name, base, spec } = route;
  const prompt = needed(args, 'prompt');
  if (args.draft || args.draftId) throw new Error(`--draft: ${name} renders no drafts.`);
  if (args.audio) throw new Error(`--audio: ${name} cannot make lips follow a recording word for word.${spec.voice ? ' --voice gives it a recording of whose voice speaks.' : ''}`);
  /** @type {string[]} */
  const said = [];
  const asked = Number(args.duration ?? 5);
  const [least, most] = spec.seconds ?? [0, 0];
  const lengths = spec.only ? spec.only.join(' or ') : `${least} to ${most}`;
  if (!Number.isFinite(asked) || asked <= 0) throw new Error(`--duration: ${name} makes ${lengths} second clips.`);
  const duration = spec.only ? nearest(spec.only, asked, s => s) : Math.min(most, Math.max(least, Math.round(asked)));
  if (duration !== asked) said.push(`${name} makes ${lengths} second clips: ${duration} s`);
  const askedSize = text(args.resolution) || spec.defaultResolution;
  const ratio = text(args['aspect-ratio']);
  if (!LINES[askedSize]) throw new Error(`--resolution: ${name} makes ${spec.sizes.join(', ')}, not ${askedSize.slice(0, 20)}.`);
  if (ratio && ratio !== 'adaptive' && ![...wide, ...TALL, '3:2'].includes(ratio)) throw new Error(`--aspect-ratio: ${name} makes ${spec.ratios.join(', ')}, not ${ratio.slice(0, 20)}.`);
  const size = spec.sizes.includes(askedSize) ? askedSize : nearest(spec.sizes, LINES[askedSize], s => LINES[s]);
  if (size !== askedSize) said.push(`${name} makes ${spec.sizes.join(', ')}: ${size}`);
  const aspect = !ratio || ratio === 'adaptive' ? '' : spec.ratios.includes(ratio) ? ratio
    : TALL.includes(ratio) && spec.ratios.includes('9:16') ? '9:16'
      : ['4:3', '1:1'].includes(ratio) && spec.ratios.includes('1:1') ? '1:1' : '16:9';
  let first = text(args['first-frame']);
  const last = text(args['last-frame']);
  let images = list(args['input-reference']);
  const clips = list(args.video), voices = list(args.voice);
  const wan = base.startsWith('alibaba/'), muse = base.startsWith('meta/'), hey = base.startsWith('heygen/');
  if (first && (muse || (!last && spec.refs && (clips.length || voices.length)))) {
    images = [first, ...images];
    said.push(muse ? `--first-frame: ${name} takes no frames: it was given as a reference picture`
      : `--first-frame: with ${voices.length ? '--voice' : 'a reference clip'} it was given as a reference picture, the clip made from references`);
    first = '';
  } else if (first && images.length && !clips.length && !voices.length) {
    images = [];
    said.push('reference pictures go with a clip made from the prompt: the frames were used');
  }
  const framed = !!(first || last);
  const refs = images.length + clips.length + voices.length > 0;
  if (last && spec.frames !== true) throw new Error(`--last-frame: ${name} takes no last frame. Leave it out, or use a model that takes one.`);
  for (const [flag, given, limit, what] of /** @type {const} */ ([['--input-reference', images, spec.refs, 'reference pictures'], ['--video', clips, spec.clip || 0, 'reference clips'], ['--voice', voices, spec.voice || 0, 'recordings']]))
    if (given.length > limit) throw new Error(`${flag}: ${name} takes ${limit ? `${limit} ${what} at most` : `no ${what}`}${limit && given === images && text(args['first-frame']) ? ', the first frame counted' : ''}.`);
  /* a first frame alone is one of the references by now */
  if (framed && refs) throw new Error(`--last-frame and ${voices.length ? '--voice' : clips.length ? '--video' : '--input-reference'} do not go together with ${name}.`);
  if (spec.frames === 'first-required' && !first) throw new Error(`--first-frame: ${name} needs a picture to start from.`);
  if (last && !first && base !== 'alibaba/happy-wan') throw new Error(`--last-frame: ${name} needs --first-frame with it.`);
  if (voices.length && spec.voiceNeedsVisual && !images.length && !clips.length) throw new Error(`--voice: ${name} needs a picture or a clip beside the recording.`);
  if (hey && !first && ['1080p','2K'].includes(size) && aspect && !['16:9','9:16'].includes(aspect))
    throw new Error(`--aspect-ratio: ${name} makes ${size} only at 16:9 or 9:16.`);
  const mode = muse && clips.length ? 'video' : refs ? 'reference' : framed ? 'image' : 'text';
  const endpoint = base + '/' + mode + '-to-video';
  const resolution = base.startsWith('minimax/') ? size.toUpperCase() : hey ? size.toLowerCase() : size;
  /** @type {Record<string, unknown>} */
  const input = { prompt, duration, resolution };
  if (aspect && (!framed || wan)) {
    input.aspect_ratio = aspect;
    if (aspect !== ratio) said.push(`${name} makes ${spec.ratios.join(', ')} clips: ${aspect}`);
  }
  if (wan) input.audio = true;
  if (framed && first) input[wan ? 'start_image_url' : 'image_url'] = await url(first);
  if (last) input.end_image_url = await url(last);
  for (const [key, paths] of /** @type {const} */ ([['reference_image_urls', images], [muse ? 'video_urls' : 'reference_video_urls', clips], ['reference_audio_urls', voices]])) {
    if (!paths.length) continue;
    const urls = [];
    for (const path of paths) urls.push(await url(path));
    input[key] = urls;
  }
  return { endpoint, input, duration, size, hasAudio: base !== 'tbc/mischief-1', said };
}

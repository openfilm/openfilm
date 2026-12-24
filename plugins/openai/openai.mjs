// @ts-check
/**
 * OpenAI with the person's own key: pictures and subtitle translation. REST API
 * (https://platform.openai.com/docs/api-reference), key as a bearer token. It no longer transcribes: whisper-1, the
 * only one of its models that timed each word, shuts down on 2027-02-26, and its newer models give no word timings.
 */
import { billedBy, call, clamp, gifFrameSize, landing, list, madePicture, mimeOf, modelOf, needed, notes, number, pictureSize, RATIO_SIZE, service, serviceUrl, text, translatedLines, translationAsk } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider */

const NAME = 'OpenAI';
/** The models it makes each kind of media with, the default first (https://developers.openai.com/api/docs/models). */
const MODELS = {
  image: [
    { id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare' },
    { id: 'gpt-image-2.6-sunburst', name: 'GPT Image 2.6 Sunburst' },
    { id: 'gpt-image-2.5-flare', name: 'GPT Image 2.5 Flare' },
    { id: 'gpt-image-2.5-sunburst', name: 'GPT Image 2.5 Sunburst' },
  ],
  translate: [
    { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
    { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
    { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' },
  ],
};
/** The qualities each picture model has, the finest last. */
const QUALITIES = /** @type {Record<string, string[]>} */ ({
  'gpt-image-2.6-flare': ['low', 'medium', 'high', 'xhigh', 'max'], 'gpt-image-2.6-sunburst': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-flare': ['low', 'medium', 'high', 'xhigh', 'max'], 'gpt-image-2.5-sunburst': ['low', 'medium', 'high', 'xhigh', 'max'],
});
/** What each picture model's tokens cost (USD each, as listed): its pictures are billed by the token. */
const TOKEN_USD = /** @type {Record<string, { text: number, image: number, out: number }>} */ ({
  'gpt-image-2.6-flare': { text: 5e-6, image: 8e-6, out: 30e-6 }, 'gpt-image-2.6-sunburst': { text: 5e-6, image: 8e-6, out: 30e-6 },
  'gpt-image-2.5-flare': { text: 5e-6, image: 8e-6, out: 30e-6 }, 'gpt-image-2.5-sunburst': { text: 5e-6, image: 8e-6, out: 30e-6 },
});
/** The picture models that make a GIF or an SVG too (the others, a PNG); one asked of another is made with the first. */
const FORMATS = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'];
/** The model that writes an SVG from the picture made for it, and what its tokens cost (USD each, as listed). */
const SVG_AUTHOR = { model: 'gpt-6-luna', reasoning: { effort: 'low' } };
const SVG_TOKEN_USD = { in: 0.1e-6, out: 0.5e-6 };
/** The most pictures a new one is made from. */
const MAX_REFS = 16;
/* what each picture model makes, as the canvas offers it (contract.mjs ModelSpec) */
for (const model of MODELS.image) {
  Object.assign(model, { spec: { ratios: Object.keys(RATIO_SIZE), refs: MAX_REFS, qualities: QUALITIES[model.id] ?? ['low', 'high'], sizes: ['1k', '2k', '4k'], transparent: true,
    mask: true, markup: true, ...(FORMATS.includes(model.id) ? { formats: ['png', 'gif', 'svg'] } : {}) } });
}

/** @type {Provider} */
const definition = {
  id: 'openai',
  name: NAME,
  env: 'OPENAI_API_KEY',
  key: { hosts: ['api.openai.com'], urls: ['OPENFILM_OPENAI_URL'] },
  keysUrl: 'https://platform.openai.com/api-keys',
  billingUrl: 'https://platform.openai.com/settings/organization/billing',
  pricingUrl: 'https://developers.openai.com/api/docs/pricing',
  verbs: ['image', 'translate'],
  models: MODELS,
  async run(verb, args, ctx) {
    const base = serviceUrl('OPENAI', 'https://api.openai.com');
    const send = (/** @type {string} */ path, /** @type {RequestInit} */ init) =>
      call(NAME, `${base}${path}`, { method: 'POST', ...init, headers: { authorization: 'Bearer {key}', ...init.headers } }, ctx);
    const post = (/** @type {string} */ path, /** @type {unknown} */ body) =>
      send(path, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    if (verb === 'image') {
      const prompt = needed(args, 'prompt');
      const ratio = text(args.ratio) || '3:2';
      if (!RATIO_SIZE[ratio]) throw new Error(`--ratio is one of ${Object.keys(RATIO_SIZE).join(', ')}.`);
      const format = text(args.format) || 'png';
      if (!['png', 'gif', 'svg'].includes(format)) throw new Error('--format is png, gif or svg.');
      const said = [];
      /* a GIF or an SVG is made by a model that makes them, the first, when the one chosen makes PNGs alone */
      const chosen = modelOf(MODELS, 'image', ctx);
      const model = format !== 'png' && !FORMATS.includes(chosen) ? FORMATS[0] : chosen;
      const nameOf = (/** @type {string} */ id) => MODELS.image.find((m) => m.id === id)?.name ?? id;
      const name = nameOf(model);
      if (model !== chosen) said.push(`--format ${format}: ${nameOf(chosen)} makes PNGs, so ${name} made it`);
      /* the quality asked, else the finest the model has below it */
      const has = QUALITIES[model] ?? ['low', 'high'];
      const asked = text(args.quality) || 'low';
      const quality = has.includes(asked) ? asked : has[has.length - 1];
      if (quality !== asked) said.push(`--quality ${asked}: ${name}'s finest is ${quality}`);
      const transparent = Boolean(args.transparent);
      const refs = list(args.ref);
      const mask = text(args.mask);
      const markup = text(args.markup);
      if (refs.length > MAX_REFS) throw new Error(`--ref: at most ${MAX_REFS} pictures.`);
      if ((mask || markup) && !refs.length) throw new Error(`--${mask ? 'mask' : 'markup'} goes with the picture it redraws: give that picture with --ref.`);
      if (mask && markup) throw new Error('--mask or --markup: one way of saying what of the picture to redraw, not both.');
      if (format === 'svg' && (refs.length || mask || markup)) throw new Error('--format svg is made from the prompt alone: no --ref, --mask or --markup.');
      if (format === 'gif' && mask) throw new Error('--format gif is made without a mask: say what moves in the prompt, or mark it with --markup.');
      /* a GIF: its frames, each as long as asked; the largest frame of the size asked that its sheet of frames allows */
      const frames = format === 'gif' ? clamp(Math.round(number(args.frames) ?? 9), 2, 16) : 0;
      const frameMs = format === 'gif' ? clamp(Math.round(number(args['frame-ms']) ?? 200), 20, 2000) : 0;
      const sized = /** @type {{ width: number, height: number }} */ (pictureSize(ratio, text(args.size) || '1k'));
      const size = format === 'gif' ? gifFrameSize(ratio, frames, sized) : sized;
      if (!size) throw new Error(`--format gif: ${frames} frames in ${ratio} do not fit a GIF: ask for fewer frames.`);
      const path = landing('image', args.out, format);
      const settings = {
        model, prompt, size: `${size.width}x${size.height}`, quality, output_format: format,
        ...(transparent && format !== 'svg' ? { background: 'transparent' } : {}),
        ...(format === 'gif' ? { frame_count: frames, frame_duration_ms: frameMs } : {}),
        ...(format === 'svg' ? { n: 1, svg: SVG_AUTHOR } : {}),
      };
      let res;
      if (refs.length) {
        /* a new picture from the ones given: the first redrawn where the mask is transparent, or where it is marked */
        const form = new FormData();
        for (const [k, v] of Object.entries(settings)) form.set(k, String(v));
        for (const ref of refs) {
          const bytes = await ctx.read(ref);
          form.append('image[]', new Blob([new Uint8Array(bytes)], { type: pictureType(bytes) ?? mimeOf(ref) }), ref.split('/').pop());
        }
        if (mask) form.set('mask', new Blob([new Uint8Array(await ctx.read(mask))], { type: 'image/png' }), mask.split('/').pop());
        if (markup) form.set('markup', new Blob([new Uint8Array(await ctx.read(markup))], { type: 'image/png' }), markup.split('/').pop());
        res = await send('/v1/images/edits', { body: form });
      } else res = await post('/v1/images/generations', settings);
      const body = /** @type {any} */ (await res.json());
      const b64 = body?.data?.[0]?.b64_json;
      if (typeof b64 !== 'string') throw new Error(`${NAME} answered without a picture.`);
      /* what it cost, by the tokens it was billed: the picture's, and an SVG's writing */
      const rates = TOKEN_USD[model];
      const u = body?.usage;
      const v = body?.svg_usage;
      const usd = rates && u ? (u.input_tokens_details?.text_tokens ?? 0) * rates.text + (u.input_tokens_details?.image_tokens ?? 0) * rates.image + (u.output_tokens ?? 0) * rates.out
        + (v ? (v.input_tokens ?? 0) * SVG_TOKEN_USD.in + (v.output_tokens ?? 0) * SVG_TOKEN_USD.out : 0) : null;
      const made = madePicture({ path, bytes: new Uint8Array(Buffer.from(b64, 'base64')), prompt, provider: 'openai', model, notes: said });
      /* a GIF plays its frames by the film's time in a clip, looping: one round is frames × frame-ms */
      const gif = format === 'gif' ? { frames, frameMs, loop: Math.round(frames * frameMs) / 1000 } : {};
      return { ...made, receipt: { ...made.receipt, quality, ...gif, ...(usd !== null ? { usd: Math.round(usd * 1e6) / 1e6 } : {}) }, cost: billedBy(NAME) };
    }
    if (verb === 'translate') {
      const ask = translationAsk(args.lines, args.language);
      const model = modelOf(MODELS, 'translate', ctx);
      const body = await (await post('/v1/responses', {
        model,
        instructions: ask.system,
        input: ask.user,
        text: { format: { type: 'json_schema', name: 'subtitles', strict: true, schema: {
          type: 'object', properties: { lines: { type: 'array', items: { type: 'string' } } }, required: ['lines'], additionalProperties: false,
        } } },
      })).json();
      const answer = (Array.isArray(body?.output) ? body.output : [])
        .flatMap((/** @type {any} */ item) => item?.type === 'message' && Array.isArray(item.content) ? item.content : [])
        .filter((/** @type {any} */ part) => part?.type === 'output_text').map((/** @type {any} */ part) => String(part.text ?? '')).join('');
      return { files: [], index: [], receipt: { provider: 'openai', model, language: text(args.language), lines: translatedLines(answer, ask.count) }, cost: billedBy(NAME) };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

/**
 * A picture's media type by its first bytes, as OpenAI takes them: a file's name may have no extension, or another's
 * (three edits refused as `application/octet-stream`, 2026-12-24). Null for anything else.
 * @param {Uint8Array} bytes
 */
function pictureType(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(12, bytes.byteLength));
  if (b.toString('latin1', 1, 4) === 'PNG' && b[0] === 0x89) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;
}

export default service(definition);

// @ts-check
/**
 * Google's Gemini API with the person's own key: pictures, video (Gemini Omni), voice-over, transcription and subtitle
 * translation. REST API (https://ai.google.dev/api), key in `x-goog-api-key`. Pictures, speech and text come from
 * `generateContent`; transcription and video use the Interactions API. Generated speech has no word timings and comes
 * as raw PCM, wrapped here in a WAV file.
 */
import { billedBy, call, clamp, download, extOf, imageSize, landing, list, madePicture, mediaSeconds, mimeOf, modelOf, mp4Facts, needed, notes, number, ownAddress, pngOnly, RATIO_SIZE, service, serviceUrl, sleep, speechUpload, takenJob, text, translatedLines, translationAsk, wav, wavSeconds } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

/** A request to Google with the key; `signal`: the run's own when not given; `how`: as `call`. @typedef {(url: string, init?: RequestInit, signal?: AbortSignal, how?: Parameters<typeof call>[4]) => Promise<Response>} Send */

const NAME = 'Google';
/** the models it makes each kind of media with, the default first (https://ai.google.dev/gemini-api/docs/models) */
const MODELS = {
  tts: [{ id: 'gemini-3.8-flash-tts', name: 'Gemini 3.8 Flash TTS' }, { id: 'gemini-3.8-flash-lite-tts', name: 'Gemini 3.8 Flash-Lite TTS' }],
  asr: [{ id: 'gemini-3.5-transcribe', name: 'Gemini 3.5 Transcribe' }],
  image: [
    /* in the place of Gemini 3.1 Flash Image, which Google deprecated on 2026-10-06; paid keys only */
    { id: 'gemini-nano-banana-3', name: 'Nano Banana 3' },
    { id: 'gemini-3-pro-image', name: 'Nano Banana Pro' },
    { id: 'gemini-3.1-flash-lite-image', name: 'Gemini 3.1 Flash-Lite Image' },
  ],
  video: [
    { id: 'gemini-omni-1.2-flash', name: 'Gemini Omni 1.2 Flash' },
  ],
  translate: [
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro' },
  ],
};
/** the image model that makes 1K pictures only */
const ONE_K_ONLY = 'gemini-3.1-flash-lite-image';
/** the most pictures each image model is made from (--ref): up to 14, Flash-Lite Image is not made for several
    (https://ai.google.dev/gemini-api/docs/image-generation) */
const IMAGE_REFS = (/** @type {string} */ model) => (model === ONE_K_ONLY ? 1 : 14);
/* what each model makes, as the canvas offers it (contract.mjs ModelSpec) */
for (const model of MODELS.image) Object.assign(model, { spec: { ratios: Object.keys(RATIO_SIZE), refs: IMAGE_REFS(model.id), sizes: model.id === ONE_K_ONLY ? ['1k'] : ['1k', '2k', '4k'] } });
for (const model of MODELS.video) Object.assign(model, { spec: { ratios: ['16:9', '9:16'], seconds: [3, 15], refs: 6, frames: true, framedMaxSeconds: 10, clip: true, sizes: ['360p', '720p', '1080p', '4K'] } });

/** The prebuilt voices (they speak every language), each with how Google describes it. */
const VOICES = /** @type {[string, string][]} */ ([
  ['Zephyr', 'Bright'], ['Puck', 'Upbeat'], ['Charon', 'Informative'], ['Kore', 'Firm'], ['Fenrir', 'Excitable'], ['Leda', 'Youthful'],
  ['Orus', 'Firm'], ['Aoede', 'Breezy'], ['Callirrhoe', 'Easy-going'], ['Autonoe', 'Bright'], ['Enceladus', 'Breathy'], ['Iapetus', 'Clear'],
  ['Umbriel', 'Easy-going'], ['Algieba', 'Smooth'], ['Despina', 'Smooth'], ['Erinome', 'Clear'], ['Algenib', 'Gravelly'], ['Rasalgethi', 'Informative'],
  ['Laomedeia', 'Upbeat'], ['Achernar', 'Soft'], ['Alnilam', 'Firm'], ['Schedar', 'Even'], ['Gacrux', 'Mature'], ['Pulcherrima', 'Forward'],
  ['Achird', 'Friendly'], ['Zubenelgenubi', 'Casual'], ['Vindemiatrix', 'Gentle'], ['Sadachbia', 'Lively'], ['Sadaltager', 'Knowledgeable'], ['Sulafat', 'Warm'],
]);

/** How long to wait between asking after a video (tests make it short). */
export const polling = { ms: 10_000 };

/** @type {Provider} */
const definition = {
  id: 'google',
  name: NAME,
  env: 'GEMINI_API_KEY',
  key: { hosts: ['generativelanguage.googleapis.com'], urls: ['OPENFILM_GOOGLE_URL'] },
  keysUrl: 'https://aistudio.google.com/apikey',
  /* AI Studio's keys page is where a key's project shows its billing */
  billingUrl: 'https://aistudio.google.com/apikey',
  pricingUrl: 'https://aistudio.google.com/docs/pricing',
  verbs: ['voice', 'tts', 'image', 'video', 'asr', 'translate'],
  models: MODELS,
  async run(verb, args, ctx) {
    const base = serviceUrl('GOOGLE', 'https://generativelanguage.googleapis.com');
    /* `signal` is the run's own, but for a request that has to go out after the run was stopped */
    const send = (/** @type {string} */ url, /** @type {RequestInit} */ init = {}, /** @type {AbortSignal} */ signal = ctx.signal, /** @type {Parameters<typeof call>[4]} */ how = {}) =>
      call(NAME, url, { ...init, headers: { 'x-goog-api-key': '{key}', 'content-type': 'application/json', ...init.headers } }, signal === ctx.signal ? ctx : { ...ctx, signal }, how);
    const generate = async (/** @type {string} */ model, /** @type {unknown} */ body) =>
      /** @type {any} */ (await (await send(`${base}/v1beta/models/${model}:generateContent`, { method: 'POST', body: JSON.stringify(body) })).json());

    if (verb === 'voice') {
      const prompt = text(args.prompt).toLowerCase();
      const ignored = ['language', 'gender'].filter((f) => text(args[f])).map((f) => `--${f} does not narrow Google's voices: they all speak every language`);
      /* the voices whose description the prompt names come first */
      const ranked = prompt ? [...VOICES].sort((a, b) => Number(prompt.includes(b[1].toLowerCase())) - Number(prompt.includes(a[1].toLowerCase()))) : VOICES;
      const limit = clamp(Math.round(number(args.limit) ?? 5), 1, VOICES.length);
      return {
        files: [],
        index: [],
        receipt: { provider: 'google', voices: ranked.slice(0, limit).map(([name, description]) => ({ voiceId: name, name, language: null, gender: null, description })), ...notes(ignored) },
      };
    }
    if (verb === 'tts') {
      const voice = needed(args, 'voice');
      const said = needed(args, 'text');
      const path = landing('audio/vo', args.out, 'wav');
      const model = modelOf(MODELS, 'tts', ctx);
      const body = await generate(model, {
        contents: [{ parts: [{ text: said }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      });
      const audio = inline(body, 'audio');
      const raw = new Uint8Array(Buffer.from(audio.data, 'base64'));
      /* raw PCM says its rate in its type: audio/L16;codec=pcm;rate=24000 */
      const bytes = /wav/i.test(audio.mimeType) ? raw : wav(raw, Number(/rate=(\d+)/.exec(audio.mimeType)?.[1]) || 24000);
      const dur = wavSeconds(bytes);
      return {
        files: [{ path, bytes }],
        index: [{ src: path, kind: 'audio', ...(dur !== null ? { dur } : {}), text: said, voice, from: { mode: 'synth', text: said, voice, provider: 'google', model } }],
        receipt: { provider: 'google', model, src: path, dur, voice, notes: ['Google gives no word timings: subtitles spread the text over the line'] },
        cost: billedBy(NAME),
      };
    }
    if (verb === 'asr') {
      const src = needed(args, 'src');
      const upload = await speechUpload(src, ctx);
      const model = modelOf(MODELS, 'asr', ctx);
      const file = await uploadFile(upload, base, send);
      try {
        const body = await (await send(`${base}/v1beta/interactions`, {
          method: 'POST',
          body: JSON.stringify({
            model,
            input: [{ type: 'audio', uri: file.uri, mime_type: file.mimeType }],
            generation_config: { transcription_config: { mode: { type: 'verbatim', timestamp_granularities: ['word'] } } },
          }),
        })).json();
        const words = interactionWords(body);
        const said = interactionText(body);
        if (said && !words.length) throw new Error(`${NAME} answered without word timestamps.`);
        return {
          files: [],
          index: [{ src, text: said, words, transcribed: true }],
          receipt: { provider: 'google', model, src, text: said, words: words.length },
          cost: billedBy(NAME),
        };
      } finally {
        /* Files otherwise remain in the person's Gemini project for up to 48 hours. Cleanup must not hide the ASR result. */
        if (/^files\/[a-z0-9-]+$/i.test(file.name)) await send(`${base}/v1beta/${file.name}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    if (verb === 'image') {
      const prompt = needed(args, 'prompt');
      pngOnly(args, 'Gemini');
      const ratio = text(args.ratio) || '3:2';
      if (!RATIO_SIZE[ratio]) throw new Error(`--ratio is one of ${Object.keys(RATIO_SIZE).join(', ')}.`);
      const model = modelOf(MODELS, 'image', ctx);
      /* the size asked; the finer qualities, a 1K picture asked, at 2K as before */
      const size = text(args.size) || '1k';
      const fine = ['high', 'xhigh', 'max'].includes(text(args.quality));
      const wanted = size !== '1k' ? size.toUpperCase() : fine ? '2K' : '1K';
      const resolution = model === ONE_K_ONLY ? '1K' : wanted;
      const refs = list(args.ref);
      const most = IMAGE_REFS(model);
      if (refs.length > most) throw new Error(`--ref: ${MODELS.image.find((m) => m.id === model)?.name ?? model} is made from at most ${most} picture${most === 1 ? '' : 's'}.`);
      const said = [
        ...(args.transparent ? ['--transparent: Gemini makes opaque pictures'] : []),
        ...(resolution !== wanted ? [`--size ${size}, --quality ${text(args.quality) || 'low'}: Flash-Lite Image makes 1K pictures only`] : []),
        ...(text(args.mask) || text(args.markup) ? ['--mask, --markup: Gemini redraws from the prompt and the --ref pictures, not a marked part'] : []),
      ];
      /* the pictures it is made from, after the prompt, as Google's examples send them */
      const pictures = await Promise.all(refs.map(async (ref) => ({ inline_data: { mime_type: mimeOf(ref), data: Buffer.from(await ctx.read(ref)).toString('base64') } })));
      const body = await generate(model, {
        contents: [{ parts: [{ text: prompt }, ...pictures] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: ratio, imageSize: resolution } },
      });
      const picture = inline(body, 'image');
      const path = landing('image', args.out, extOf(picture.mimeType, 'png'));
      return { ...madePicture({ path, bytes: new Uint8Array(Buffer.from(picture.data, 'base64')), prompt, provider: 'google', model, notes: said }), cost: billedBy(NAME) };
    }
    if (verb === 'translate') {
      const ask = translationAsk(args.lines, args.language);
      const model = modelOf(MODELS, 'translate', ctx);
      const body = await generate(model, {
        systemInstruction: { parts: [{ text: ask.system }] },
        contents: [{ role: 'user', parts: [{ text: ask.user }] }],
        generationConfig: { responseMimeType: 'application/json' },
      });
      const answer = (body?.candidates?.[0]?.content?.parts ?? []).map((/** @type {any} */ p) => String(p?.text ?? '')).join('');
      return { files: [], index: [], receipt: { provider: 'google', model, language: text(args.language), lines: translatedLines(answer, ask.count) }, cost: billedBy(NAME) };
    }
    if (verb === 'video' && (text(args.audio) || text(args.voice))) {
      throw new Error(`--${text(args.audio) ? 'audio' : 'voice'}: Gemini Omni takes no recording. A person speaks the words written in the prompt in quotes, with the clip's own sound; a clip whose lips follow a recording is fal's.`);
    }
    if (verb === 'video') return video(args, ctx, base, send);
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

/**
 * A prepared file uploaded with Gemini's resumable Files API. The returned upload address is accepted only on
 * Google's configured origin, so the person's key and bytes cannot be redirected elsewhere.
 * @param {{ blob: Blob, name: string, size: number }} upload @param {string} base
 * @param {Send} send
 */
async function uploadFile(upload, base, send) {
  const mimeType = upload.blob.type || mimeOf(upload.name);
  const started = await send(`${base}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-upload-protocol': 'resumable',
      'x-goog-upload-command': 'start',
      'x-goog-upload-header-content-length': String(upload.size),
      'x-goog-upload-header-content-type': mimeType,
    },
    body: JSON.stringify({ file: { display_name: upload.name } }),
  });
  const uploadUrl = ownAddress(NAME, started.headers.get('x-goog-upload-url'), base);
  const body = await (await send(uploadUrl, {
    method: 'POST',
    headers: {
      'content-type': mimeType,
      'content-length': String(upload.size),
      'x-goog-upload-offset': '0',
      'x-goog-upload-command': 'upload, finalize',
    },
    body: upload.blob,
  })).json();
  const file = body?.file;
  const uri = text(file?.uri), name = text(file?.name);
  if (!uri || !name) throw new Error(`${NAME} did not keep the upload.`);
  return { uri, name, mimeType: text(file?.mimeType ?? file?.mime_type) || mimeType };
}

/** Seconds from a protobuf duration such as `0.450s`. @param {unknown} value */
function offsetSeconds(value) {
  const raw = typeof value === 'string' ? value.trim().replace(/s$/, '') : value;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/** The text output parts of a completed interaction. @param {any} body */
function interactionContents(body) {
  return (Array.isArray(body?.steps) ? body.steps : [])
    .filter((/** @type {any} */ step) => !step?.type || step.type === 'model_output')
    .flatMap((/** @type {any} */ step) => Array.isArray(step?.content) ? step.content : []);
}

/** @param {any} body */
function interactionText(body) {
  const direct = text(body?.output_text ?? body?.outputText);
  return direct || interactionContents(body).map((/** @type {any} */ part) => text(part?.text)).filter(Boolean).join(' ').trim();
}

/** Gemini word annotations as OpenFilm's provider word contract. @param {any} body */
function interactionWords(body) {
  return interactionContents(body).flatMap((/** @type {any} */ part) => Array.isArray(part?.annotations) ? part.annotations : [])
    .filter((/** @type {any} */ a) => a?.type === 'word_info' && text(a?.text))
    .map((/** @type {any} */ a) => {
      const start = offsetSeconds(a.start_offset ?? a.startOffset);
      const end = offsetSeconds(a.end_offset ?? a.endOffset);
      return start === null ? null : { token: text(a.text), start, end: end === null || end < start ? start : end };
    }).filter(Boolean);
}

/** The first inline file of a `generateContent` answer, or a sentence saying why there is none. */
function inline(/** @type {any} */ body, /** @type {string} */ what) {
  const parts = body?.candidates?.[0]?.content?.parts ?? [];
  /* the last one made: a model that thinks (Nano Banana 3) can send its drafts first, each marked as a thought */
  const made = (/** @type {boolean} */ drafts) => parts.filter((/** @type {any} */ p) => drafts || p?.thought !== true)
    .map((/** @type {any} */ p) => p?.inlineData ?? p?.inline_data).filter((/** @type {any} */ d) => typeof d?.data === 'string');
  const found = made(false).at(-1) ?? made(true).at(-1);
  if (found) return { data: /** @type {string} */ (found.data), mimeType: String(found.mimeType ?? found.mime_type ?? '') };
  const why = body?.promptFeedback?.blockReason ?? body?.candidates?.[0]?.finishReason;
  throw new Error(`Gemini made no ${what}${why ? ` (${why})` : ''}.`);
}

/**
 * A Gemini Omni clip with its own sound: 3 to 15 seconds (10 at most between a first and a last frame), 16:9 or 9:16,
 * 360p to 4K. Made from the prompt, from a first (and last) frame, or from up to 6 reference pictures; or from a clip
 * (`--video`), edited or continued as the prompt says. Asked through the Interactions API in the background, asked
 * after until it is done, and deleted once it is over and its clip is saved. The interaction is kept with the run as
 * Google takes it (`checkpoint`), so a run stopped or cut off is not paid twice: started again (`resume`), or collected
 * from the project's pending runs, it asks after the same interaction. So a stop leaves a kept interaction running, as
 * fal's queue is; one that is not kept is cancelled. The clip comes back as a file address, since an answer carries 4
 * MB at most inline; the file is asked after until it is ready, then downloaded with the key.
 * @param {Record<string, unknown>} args @param {RunContext} ctx @param {string} base
 * @param {Send} send
 */
async function video(args, ctx, base, send) {
  const prompt = needed(args, 'prompt');
  const path = landing('video', args.out, 'mp4');
  const model = modelOf(MODELS, 'video', ctx);
  const said = [];
  const clip = text(args.video);
  const first = clip ? '' : text(args['first-frame']);
  const last = clip ? '' : text(args['last-frame']);
  if (clip) for (const name of ['first-frame', 'last-frame']) if (text(args[name])) said.push(`--${name}: Gemini Omni makes it from the clip: it was left out`);
  if (last && !first) throw new Error('--last-frame: Gemini Omni ends on a last frame only after a first one. Give --first-frame too.');
  let refs = list(args['input-reference']);
  if (refs.length && first) { said.push('reference pictures go with a clip made from the prompt: the frames were used'); refs = []; }
  if (refs.length > 6) { said.push('Gemini Omni takes 6 reference pictures: the rest were left out'); refs = refs.slice(0, 6); }

  /* a clip edited or continued needs a length said: the seconds asked (a continuation adds 3 to 10), else the clip's own */
  const length = clip ? await mediaSeconds(ctx.root, clip) : null;
  if (length !== null && length > 30.05) {
    throw new Error(`--video: Gemini Omni edits clips of 15 s at most and continues them to 30 s at most, and ${clip} is ${Math.round(length * 10) / 10} s: trim it to the part to make again.`);
  }
  const asked = number(args.duration) ?? (!clip ? 8 : length !== null ? Math.round(length) : null);
  const longest = first && last ? 10 : 15;
  const seconds = asked === null ? null : clamp(Math.round(asked), 3, longest);
  if (asked !== null && seconds !== asked) said.push(`Gemini Omni makes 3 to ${longest} second clips${first && last ? ' between two frames' : ''}: ${seconds} s`);

  /* with a first frame and no ratio asked, the picture's own shape decides; a clip keeps its own unless one is asked */
  let ratio = text(args['aspect-ratio']);
  if (!ratio && first) { const size = imageSize(await ctx.read(first)); ratio = size && size.h > size.w ? '9:16' : '16:9'; }
  const tall = ['9:16', '3:4', '2:3', '9:21'].includes(ratio);
  const aspect = clip && (!ratio || ratio === 'adaptive') ? '' : tall ? '9:16' : '16:9';
  if (ratio && aspect && ratio !== aspect && ratio !== 'adaptive') said.push(`Gemini Omni makes 16:9 or 9:16 clips: ${aspect}`);
  const askedSize = text(args.resolution);
  const resolution = OMNI_SIZES[askedSize.toLowerCase()] ? askedSize.toLowerCase() : '720p';
  if (askedSize && resolution !== askedSize.toLowerCase()) said.push(`Gemini Omni makes ${Object.keys(OMNI_SIZES).join(', ')}: ${resolution}`);

  /* an interaction Google took before (kept, the run started again): asked after, never started and paid again */
  const resumed = ctx.resume ? text(ctx.resume.id) : '';
  if (ctx.resume && !/^[\w-]+$/.test(resumed)) throw new Error(`${NAME}: the video this run started before can't be asked after.`);
  const picture = async (/** @type {string} */ file) => ({ type: 'image', data: Buffer.from(await ctx.read(file)).toString('base64'), mime_type: mimeOf(file) });
  const pictures = resumed ? [] : await Promise.all([first, last, ...refs].filter(Boolean).map(picture));
  const given = clip && !resumed ? await omniUpload(clip, ctx, base, send) : null;
  /** @type {string} the interaction's address, once it has started */
  let at = '';
  /* whether it reached a final status: only then may it be deleted; and whether its clip is still to be saved */
  let ended = false, toCollect = false;
  /* a finished interaction is deleted, as Google otherwise keeps it with the clip in it */
  const forget = () => send(at, { method: 'DELETE' }, AbortSignal.timeout(30_000)).then(() => {}, () => {});
  try {
    /** @type {any} */
    let answer;
    if (resumed) answer = { id: resumed, status: 'in_progress' };
    else {
      /* the role of a single first frame, and of reference pictures, is set; two frames are read as a start and an
         end; whether a clip is edited or continued, the prompt says */
      const task = clip ? '' : first && !last ? 'image_to_video' : refs.length ? 'reference_to_video' : '';
      const parts = [...(given ? [{ type: 'video', uri: given.uri, mime_type: given.mimeType }] : []), ...pictures];
      const body = {
        model,
        input: parts.length ? [...parts, { type: 'text', text: prompt }] : prompt,
        response_format: { type: 'video', delivery: 'uri', ...(aspect ? { aspect_ratio: aspect } : {}), resolution, ...(seconds !== null ? { duration: `${seconds}s` } : {}) },
        ...(task ? { generation_config: { video_config: { task } } } : {}),
      };
      /* run in the background, so a long clip does not wait on one open request */
      answer = await (await send(`${base}/v1beta/interactions`, { method: 'POST', body: JSON.stringify({ ...body, background: true }) })).json();
    }
    const id = text(answer?.id);
    if (id && !/^[\w-]+$/.test(id)) throw new Error(`${NAME} did not start the video.`);
    if (id) {
      at = `${base}/v1beta/interactions/${id}`;
      await ctx.checkpoint?.({ id });
    }
    try {
      /* only a running interaction is asked after: an answer with no status is read as it is. One resumed is asked at
         once: it may have been done for a while */
      for (let wait = !resumed; at && answer?.status === 'in_progress'; wait = true) {
        if (wait) await sleep(polling.ms, ctx.signal);
        answer = await (await send(at, {}, ctx.signal, takenJob)).json();
      }
    } catch (e) {
      /* stopped: one kept with the run goes on being made, to be collected; one not kept is cancelled (the run's own
         signal is spent, so the cancel goes with its own) */
      if (ctx.signal?.aborted && !ctx.checkpoint) send(`${at}/cancel`, { method: 'POST' }, AbortSignal.timeout(30_000)).catch(() => {});
      throw e;
    }
    ended = ['completed', 'failed', 'cancelled'].includes(text(answer?.status));
    const why = text(answer?.error?.message) || interactionText(answer);
    if (text(answer?.status) && answer.status !== 'completed') throw Object.assign(new Error(`Gemini Omni could not make the clip${why ? `: ${why}` : ` (${answer.status})`}.`), { rejected: true });
    const made = interactionContents(answer).find((/** @type {any} */ c) => c?.type === 'video' && (typeof c.data === 'string' || typeof c.uri === 'string'));
    if (!made) throw Object.assign(new Error(`Gemini Omni made no clip${why ? `: ${why}` : ''}.`), { rejected: true });
    /* one kept with the run stays at Google until the project has the clip (`complete`), to be asked for again */
    toCollect = Boolean(ctx.checkpoint);
    const bytes = typeof made.data === 'string' ? new Uint8Array(Buffer.from(made.data, 'base64')) : await omniFile(made.uri, ctx, base, send);
    /* its length and size as made; when the file does not say, as asked */
    const facts = mp4Facts(bytes);
    const [w, h] = OMNI_SIZES[resolution];
    const [width, height] = facts?.w && facts.h ? [facts.w, facts.h] : clip ? [null, null] : tall ? [h, w] : [w, h];
    const dur = facts?.seconds ?? seconds ?? length ?? 10;
    return {
      files: [{ path, bytes }],
      index: [{ src: path, kind: 'video', ...(width && height ? { w: width, h: height } : {}), dur, hasAudio: true, from: {
        mode: 'generate', prompt, provider: 'google', model, resolution, sec: dur,
        ...(first ? { firstFrame: first } : {}), ...(last ? { lastFrame: last } : {}), ...(refs.length ? { refs } : {}), ...(clip ? { clip } : {}),
      } }],
      receipt: { provider: 'google', model, src: path, dur, ...(width && height ? { width, height } : {}), hasAudio: true, resolution, ...notes(said) },
      cost: billedBy(NAME),
      ...(toCollect && ended ? { complete: forget } : {}),
    };
  } catch (e) {
    /* its file failed at Google: there is nothing left to collect */
    if (/** @type {{ rejected?: boolean }} */ (e)?.rejected) toCollect = false;
    throw e;
  } finally {
    /* one that is still being made (a poll failed, or the run was stopped), or whose clip is not saved yet, is not
       deleted: that would lose a clip being paid for */
    if (at && ended && !toCollect) await forget();
    /* an uploaded clip otherwise stays in the person's Gemini project for up to 48 hours; it is left while a kept
       interaction may still be making the clip from it (a resumed run uploads none: the first one's goes in 48 hours) */
    if (given && !(at && !ended && ctx.checkpoint)) await send(`${base}/v1beta/${given.name}`, { method: 'DELETE' }).catch(() => {});
  }
}

/** Each size Gemini Omni makes, wide. */
const OMNI_SIZES = /** @type {Record<string, [number, number]>} */ ({ '360p': [640, 360], '720p': [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160] });

/**
 * A project clip uploaded with the Files API for Gemini Omni to edit or continue, asked after until it is ready.
 * @param {string} clip @param {RunContext} ctx @param {string} base
 * @param {Send} send
 */
async function omniUpload(clip, ctx, base, send) {
  const bytes = await ctx.read(clip);
  const file = await uploadFile({ blob: new Blob([new Uint8Array(bytes)], { type: mimeOf(clip) }), name: clip.split('/').pop() ?? clip, size: bytes.length }, base, send);
  try {
    await fileReady(file.name, 'take the clip', ctx, base, send);
  } catch (e) {
    await send(`${base}/v1beta/${file.name}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }
  return file;
}

/**
 * A made clip sent back as a file address: asked after until the file is ready, then downloaded with the key, on
 * Google's own origin only.
 * @param {string} uri @param {RunContext} ctx @param {string} base
 * @param {Send} send
 */
async function omniFile(uri, ctx, base, send) {
  const at = ownAddress(NAME, uri, base);
  const id = /\/files\/([^/:?]+)/.exec(new URL(at).pathname)?.[1];
  if (id) await fileReady(`files/${id}`, 'finish the clip', ctx, base, send, true);
  return (await download(NAME, at, ctx, { headers: { 'x-goog-api-key': '{key}' } }, takenJob)).bytes;
}

/**
 * Waits until a file of the Files API (`files/…`) is ready to use, asking after it until the run is cancelled.
 * @param {string} name @param {string} what what failed, said when it does @param {RunContext} ctx @param {string} base
 * @param {Send} send
 */
async function fileReady(name, what, ctx, base, send, resultFile = false) {
  if (!/^files\/[a-z0-9-]+$/i.test(name)) return;
  for (;;) {
    const file = /** @type {any} */ (await (await send(`${base}/v1beta/${name}`, {}, ctx.signal, { ...takenJob, resultFile })).json());
    if (file?.state === 'FAILED') throw Object.assign(new Error(`Gemini Omni could not ${what}${text(file.error?.message) ? `: ${text(file.error.message)}` : ''}.`), { rejected: true });
    if (!file?.state || file.state === 'ACTIVE') return;
    await sleep(polling.ms, ctx.signal);
  }
}

export default service(definition);

// @ts-check
// Fish Audio with a personal API key. See https://docs.fish.audio/features/text-to-speech
// and https://docs.fish.audio/api-reference/endpoint/model/list-models.
import { billedBy, call, clamp, landing, modelOf, needed, notes, number, service, serviceUrl, text, wavSeconds } from 'openfilm/service';

const NAME = 'Fish Audio';
const MODELS = {
  tts: [
    { id: 's3-pro', name: 'S3 Pro' },
    { id: 's2.1-pro', name: 'S2.1 Pro' },
    { id: 's2-pro', name: 'S2 Pro' },
  ],
};

/** @type {import('openfilm/service').Provider} */
const definition = {
  id: 'fishaudio',
  name: NAME,
  env: 'FISH_API_KEY',
  key: { hosts: ['api.fish.audio'], urls: ['OPENFILM_FISHAUDIO_URL'] },
  keysUrl: 'https://fish.audio/app/api-keys',
  billingUrl: 'https://fish.audio/app/developers/billing/',
  pricingUrl: 'https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits',
  verbs: ['voice', 'tts'],
  models: MODELS,
  async run(verb, args, ctx) {
    const base = serviceUrl('FISHAUDIO', 'https://api.fish.audio');
    const headers = { authorization: 'Bearer {key}' };
    if (verb === 'voice') {
      const limit = clamp(Math.round(number(args.limit) ?? 5), 1, 100);
      const query = new URLSearchParams({ page_size: String(limit), sort_by: 'score' });
      if (text(args.prompt)) query.set('title', text(args.prompt));
      if (text(args.language)) query.set('language', text(args.language).toLowerCase().split(/[-_]/)[0]);
      const res = await call(NAME, `${base}/model?${query}`, { headers }, ctx);
      const body = await res.json();
      if (!Array.isArray(body?.items)) throw new Error('Fish Audio returned an invalid voice list.');
      const voices = [];
      for (const item of body.items) {
        const voiceId = text(item?._id);
        if (!voiceId || item.dmca_taken_down || (item.state && item.state !== 'trained')) continue;
        const languages = Array.isArray(item.languages) ? item.languages.map(text).filter(Boolean) : [];
        voices.push({ voiceId, name: text(item.title) || voiceId, language: languages.join(', ') || null,
          gender: null, description: text(item.description) || null });
        if (voices.length >= limit) break;
      }
      const said = text(args.gender) ? ['Fish Audio does not filter voices by gender.'] : [];
      return { files: [], index: [], receipt: { provider: 'fishaudio', voices, ...notes(said) } };
    }
    if (verb === 'tts') {
      const voice = needed(args, 'voice');
      const said = needed(args, 'text');
      const path = landing('audio/vo', args.out, 'wav');
      const model = modelOf(MODELS, 'tts', ctx);
      const res = await call(NAME, `${base}/v1/tts`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', model },
        body: JSON.stringify({ text: said, reference_id: voice, format: 'wav' }),
      }, ctx, { retryThrottle: true });
      const bytes = new Uint8Array(await res.arrayBuffer());
      const dur = wavSeconds(bytes);
      if (!dur || Buffer.from(bytes.subarray(8, 12)).toString() !== 'WAVE') throw new Error('Fish Audio returned no playable WAV audio.');
      return {
        files: [{ path, bytes }],
        index: [{ src: path, kind: 'audio', dur, text: said, voice, from: { mode: 'synth', text: said, voice, provider: 'fishaudio', model } }],
        receipt: { provider: 'fishaudio', model, src: path, dur, voice },
        cost: billedBy(NAME),
      };
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
};

export default service(definition);

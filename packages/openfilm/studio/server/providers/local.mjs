// @ts-check
/**
 * Local services as a provider: transcripts (asr) by Whisper and backgrounds taken out of pictures (cutout) by BiRefNet,
 * run on this computer, free and offline. It takes no key: it is connected while one of its models is installed and on
 * (Settings → Services → Local services; src/local-models.mjs), and makes only the kinds it has such a model of, with
 * those models. Each run is a process of its own (src/local-run.mjs).
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelEntry, modelOn, modelReady } from '../../../src/local-models.mjs';
import { nodeProgram } from '../../../src/node-program.mjs';
import { ffmpeg } from '../../../src/media-tools.mjs';
import { landing, madePicture, needed, round } from './common.mjs';

/** @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb */

const NAME = 'Local services';
/** Every model it could run, by kind, the default first. */
const ALL = /** @type {Partial<Record<Verb, { id: string, name: string }[]>>} */ ({
  asr: [{ id: 'whisper-small', name: 'Whisper Small' }, { id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo' }],
  cutout: [{ id: 'birefnet-lite', name: 'BiRefNet Lite' }],
});

/** Whether a model is installed and on. */
const works = (/** @type {{ id: string }} */ { id }) => {
  const entry = modelEntry(id);
  return Boolean(entry && modelReady(entry) && modelOn(entry));
};

/** The models installed and on, by kind. */
const usable = () => Object.fromEntries(Object.entries(ALL).map(([verb, models]) => [verb, (models ?? []).filter(works)]));

/**
 * The models installed and on that hear a person speak (voice input): SenseVoiceSmall too, which times no word and so
 * makes no transcript. None while Local services is off as a whole, as versions before could leave it.
 */
export const voiceModels = (/** @type {{ off?: string[] }} */ settings) => (settings.off?.includes('local') ? []
  : [{ id: 'sensevoice-small', name: 'SenseVoiceSmall' }, ...(ALL.asr ?? [])].filter(works));

/** The kinds with a model. @param {Partial<Record<Verb, unknown[]>>} models */
const kinds = (models) => /** @type {Verb[]} */ (Object.keys(models).filter((verb) => (models[/** @type {Verb} */ (verb)] ?? []).length > 0));

const RUN = fileURLToPath(new URL('../../../src/local-run.mjs', import.meta.url));

/**
 * What it has now: read when first asked and again on `refresh`, not as this module loads (src/local-models.mjs, which
 * says what is installed, may be loading still when this is read: they reach each other through the library).
 * @type {ReturnType<typeof usable> | null}
 */
let have = null;
const now = () => (have ??= usable());

/** A model run (local-run.mjs, on OpenFilm's Node), stopped with `signal`; what it printed, or a sentence saying why it failed. */
function runLocal(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal) {
  const node = nodeProgram();
  return new Promise((done, fail) => {
    execFile(node.command, [node.file(RUN), ...args], { signal, maxBuffer: 64 << 20, windowsHide: true, env: node.env }, (e, stdout) => {
      const line = String(stdout).trim().split('\n').at(-1) ?? '';
      let out = null;
      try { out = JSON.parse(line); } catch { /* it died before it said */ }
      if (out && !out.error) done(out);
      else fail(new Error(out?.error ?? (signal.aborted ? 'stopped' : `the model stopped: ${e?.message ?? 'no answer'}`)));
    });
  });
}

/** @type {Provider} */
export default {
  id: 'local',
  name: NAME,
  env: '',
  keysUrl: '',
  billingUrl: '',
  /* the kinds it has a model of now (refresh), and those models */
  get verbs() { return kinds(now()); },
  get models() { return now(); },
  ready: () => kinds(usable()).length > 0,
  refresh: async function () { have = usable(); },
  async run(verb, args, ctx) {
    const models = usable()[verb] ?? [];
    const model = models.find((m) => m.id === ctx.model) ?? models[0];
    if (!model) throw new Error(`No local model for ${verb} is installed and on: install one in Studio (Settings → Services → Local services).`);
    const tmp = await mkdtemp(join(tmpdir(), 'openfilm-local-'));
    try {
      if (verb === 'asr') {
        const src = needed(args, 'src');
        const samples = join(tmp, 'speech.f32');
        ctx.say(`Transcribing on this computer with ${model.name}…`);
        await ffmpeg(['-i', join(ctx.root, src), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', samples], { what: 'reading the speech' }).done;
        const seconds = (await readFile(samples)).length / 4 / 16000;
        const { text, words } = /** @type {{ text: string, words: { token: string, start: number, end: number }[] }} */ (await runLocal(['asr', model.id, samples], ctx.signal));
        return {
          files: [],
          index: [{ src, dur: round(seconds), text, words, transcribed: true }],
          receipt: { provider: 'local', model: model.id, src, text, words: words.length },
        };
      }
      if (verb === 'cutout') {
        const src = needed(args, 'src');
        const path = landing('image', args.out, 'png');
        const out = join(tmp, 'cutout.png');
        ctx.say(`Taking the background out on this computer with ${model.name}…`);
        const { kept } = /** @type {{ kept: number }} */ (await runLocal(['cutout', model.id, join(ctx.root, src), out], ctx.signal));
        const made = madePicture({ path, bytes: new Uint8Array(await readFile(out)), prompt: '', provider: 'local', model: model.id,
          notes: kept < 0.01 ? ['Almost nothing was kept: the model found no one thing the picture is of.'] : [] });
        return { ...made, index: made.index.map((row) => ({ ...row, from: { mode: 'cutout', src, provider: 'local', model: model.id } })) };
      }
      throw new Error(`${NAME} does not do ${verb}.`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  },
};


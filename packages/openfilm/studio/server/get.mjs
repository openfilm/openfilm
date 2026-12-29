// @ts-check
/**
 * `openfilm media get`: media for a project (voice-over, music, sound effects, transcripts, pictures, video) from a provider
 * the person connected with their own key (providers/). The CLI sends the verb and its options to Studio (`/api/get`);
 * here they are checked, a provider is picked (`--via`, else the person's choice in Studio's Settings; none chosen,
 * nothing runs), it runs, and what comes back lands in the project: files under assets/ only, and timed speech's
 * transcript beside it (transcripts.mjs). The answer is the receipt the agent reads, without what it cost.
 *
 * Who makes the media, with which model and for what price is the person's business, chosen in Studio: the agent is
 * told what it can get here now, and for what is not connected, which services make it.
 *
 * A video clip spends a lot, so the person confirms it first, in the Studio page showing the project (an `ask` event on
 * its stream, answered with POST /api/get/asks/:id) while the CLI waits. Only the person's own key can confirm
 * spending with `--yes`. An agent needs the project open in Studio.
 *
 * A provider whose account has no balance left for a run (code 'balance', the same for every provider) is said once to
 * the person, in the Studio pages showing the project (a `notice` event, with where to top it up), and to the agent,
 * which stops. Nothing anyone reads here carries an amount: that is on each provider's own page.
 *
 * Subtitle translation (`subtitleTranslator`, for captions.mjs) is the person's agent's own model's work in an app with
 * a chat (`askAgent`), else it goes through the provider chosen for `translate`.
 *
 * Web search and reading web pages (WEB_VERBS) are listed only for an agent without web tools of its own: the app's
 * own agents say so with OPENFILM_GET_WEB=1 (the CLI asks for them); an agent like Claude Code or Codex searches with
 * its own. Either can run them.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { mediaTransfer } from './media-transfer.mjs';
import { writingSession } from './atomic.mjs';
import { fileURLToPath } from 'node:url';
import { clipKind } from '../../src/media-kind.mjs';
import { isProjectFolder } from '../../src/project-folder.mjs';
import { spokenLines } from './transcripts.mjs';
import { dropTranscripts, readTranscript, transcriptIsCurrent, transcriptPath, writeTranscript } from './transcripts.mjs';
import { inside, readable } from './files.mjs';
import { HttpError, errorText, json, readJson } from './http.mjs';
import { kindOf, providerKey } from './keys.mjs';
import { CREDITS_FILE, addCredits } from './credits.mjs';
import { keyOf, takesNoKey } from './providers/catalog.mjs';
import { doorFor } from './providers/door.mjs';
import { chooseProvider, chosenModel, freshProviders, listProviders, madeNowWith, providerSettings, runOfKey, servicesReady } from './providers/index.mjs';
import { pluginsDir } from '../../src/plugins-dir.mjs';
import { isKlingPreview, noteMade, videoDraft } from './media-made.mjs';
import { addedDir } from './providers/added.mjs';
import { fitPcm, isOutputName, mediaSeconds, STS_SPEECH_RATE, translatedLines, translationAsk, wav } from './providers/common.mjs';
import { CALL_TIMEOUT_SEC, callService, servicesHelp } from './custom-services.mjs';
import { privateVoiceForSpeech, SAMPLE_INPUT } from './voices.mjs';
import { voiceAssets, voiceFolder } from './voice-store.mjs';
import { libraryVoices } from './library.mjs';
import { privateVoiceAlias, routeVoice } from './voice-route.mjs';
import { mediaInput } from './media-input.mjs';

/**
 * @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res
 * @typedef {import('./providers/contract.mjs').Provider} Provider
 * @typedef {import('./providers/contract.mjs').RunResult} RunResult
 * @typedef {import('./providers/contract.mjs').Spend} Spend
 * @typedef {import('./providers/contract.mjs').Verb} Verb
 * @typedef {{ token: string, startSec: number, endSec?: number }} TranslatedWord a word of the voice, its times (s)
 * Translates one voice's lines: one string per line, in order. Given each line's times in the source (`times`), and
 * for context the voice's whole text, its words' times (from the transcript's timed words, else one per line) and
 * its length. Throws an Error with `code: 'not-connected'` (or `status: 401`) when there is no provider to do it with.
 * @typedef {(job: { src: string, language: string, lines: string[], times: { startSec: number, endSec: number }[], text: string, words: TranslatedWord[], dur: number, signal?: AbortSignal }) => Promise<string[]>} TranslateLines
 * Transcribes one source of the project (writing its transcript), or throws an Error saying why it could not (no
 * service for it: `code: 'not-connected'`).
 * @typedef {(root: string, src: string, signal: AbortSignal) => Promise<void>} Transcribe
 */

/**
 * An option: `value` names what it takes in the help (none: a switch). `path`: a project file it names, which must be
 * a recording (`speech`) or a picture. `optIn`: listed, and passed on, only while the provider that serves the verb
 * says it takes it (its `takes`, providers/contract.mjs); for every other provider it is neither shown nor sent.
 * @typedef {{ value?: string, required?: boolean, repeat?: boolean | 'many', choices?: string[], min?: number, max?: number,
 *   integer?: boolean, default?: string | number, alias?: string, path?: 'speech' | 'picture' | 'clip', optIn?: boolean }} Option
 * @typedef {{ help: string, dir?: string, timeoutSec: number, options: Record<string, Option> }} VerbSpec
 */

const out = /** @type {Option} */ ({ value: 'name', required: true });
const prompt = /** @type {Option} */ ({ value: 'text', required: true });
/** The longest part of a recording `sts` changes at once (s), and the shortest. */
const STS_MOST_S = 20 * 60;
const STS_LEAST_S = 0.3;

/** The verbs, their options and where their files go. A provider takes the options it can honor and says so for the rest. */
export const VERBS = /** @type {Record<string, VerbSpec>} */ ({
  voice: {
    help: 'Find voices for tts: voiceId, name, language, gender and description.',
    timeoutSec: 60,
    options: { language: { value: 'code' }, gender: { value: 'gender', choices: ['m', 'f'] }, prompt: { value: 'text' },
      limit: { value: 'n', min: 1, max: 100, integer: true, default: 5, alias: 'n' } },
  },
  tts: {
    help: 'Voice-over: one line spoken. Returns src, dur and its transcript: a WebVTT of the text in pause-separated cues, in source seconds. Its word timing is kept, so never run asr on it. '
      + 'Two voices (--voice twice, or "a+b") speak a dialogue, where a service has a model for it: each line of --text is one turn, the voices taking turns from the first, or a line starting "1:" or "2:" says whose; each turn is a cue.',
    dir: 'assets/audio/vo', timeoutSec: 600,
    options: { out, text: { value: 'text', required: true }, voice: { value: 'voiceId', required: true, repeat: 'many' } },
  },
  sts: {
    help: 'A recording\'s voice changed for another\'s (speech to speech): its words, pace, pauses and feeling kept, only the voice another, and as long as '
      + 'the part it changes, to the sample, so it takes that part\'s place on the timeline (a sound clip in place of the one it was, or a video\'s own sound '
      + 'taken off it). --src a sound or video file in the project; --from and --to the part of it, in its own seconds (all of it without them, '
      + `${STS_MOST_S / 60} minutes at most); --track which of its sounds (from 1). --voice a voice of the service (\`openfilm media get voice\` lists them), or one of the `
      + 'person\'s own voices (by its name in Studio). Returns src and dur; its transcript is the recording\'s own words of that part, so never run asr on it.',
    dir: 'assets/audio/vo', timeoutSec: 1200,
    options: { out, src: { value: 'path', required: true, path: 'speech' }, voice: { value: 'voiceId', required: true },
      from: { value: 'seconds', min: 0, max: 86400 }, to: { value: 'seconds', min: 0.1, max: 86400 }, track: { value: 'n', min: 1, max: 64, integer: true } },
  },
  sfx: {
    help: 'A sound effect. Returns src, its measured dur and, when measured, attack (seconds into the file where the hit is) and peakDb. --sec is a request: the dur returned is what it is. May use credits from the selected service. If it fails, tell the person before trying again or switching services.',
    dir: 'assets/audio/sfx', timeoutSec: 300,
    options: { out, prompt, sec: { value: 'seconds', min: 0.5, max: 22 } },
  },
  music: {
    help: 'Music. Returns src and its measured dur. --sec is a request and the track is often longer: play the part you need with a media fragment on the clip\'s src (#t=in,out). May use credits from the selected service. If it fails, tell the person before trying again or switching services.',
    dir: 'assets/audio/music', timeoutSec: 300,
    options: { out, prompt, sec: { value: 'seconds', min: 3, max: 300 } },
  },
  asr: {
    help: 'Transcribe a recording in the project. Returns a preview of the text and its transcript: a WebVTT of the whole text in pause-separated cues, each labeled with the pause before it; cut only in pauses of 0.12 s or more. What is transcribed already is not done again (--force redoes a recording; synthesized speech never needs it).',
    timeoutSec: 900,
    options: { src: { value: 'path', required: true, path: 'speech' }, force: {} },
  },
  cutout: {
    help: 'Take the background out of a picture in the project: the same picture as a PNG, what it is of kept and the rest transparent. Returns its path and size.',
    dir: 'assets/image', timeoutSec: 300,
    options: { src: { value: 'path', required: true, path: 'picture' }, out },
  },
  'image-search': {
    help: 'Find pictures on the web and download them (1 to 8). Returns their paths and sizes.',
    dir: 'assets/image', timeoutSec: 300,
    options: { out, prompt, n: { value: 'n', min: 1, max: 8, integer: true, default: 1, alias: 'limit' } },
  },
  'video-search': {
    help: 'Find video clips on the web and download them (1 to 4), each with who made it and its page, the credit the film gives it; --orientation landscape, portrait or square. Returns their paths, lengths and sizes.',
    dir: 'assets/video', timeoutSec: 600,
    options: { out, prompt, n: { value: 'n', min: 1, max: 4, integer: true, default: 1, alias: 'limit' },
      orientation: { value: 'orientation', choices: ['landscape', 'portrait', 'square'] } },
  },
  image: {
    help: 'Make one picture, or a new one from pictures in the project (--ref, up to 16; with --mask, a PNG whose transparent part is what is redrawn of the first; or --markup, a transparent PNG the size of the first with what to change drawn or written on it). --quality low is quick and costs least, max is finest and slowest; --size 1k, 2k or 4k. --format gif makes a looping animation of --frames (2 to 16) frames of --frame-ms each: a GIF clip plays its frames by the film\'s time, looping, so one round lasts frames × frame-ms. --format svg makes a vector picture from the prompt alone, its shapes elements a page can change. Returns its path and size.',
    dir: 'assets/image', timeoutSec: 300,
    options: { out, prompt, ratio: { value: 'ratio', choices: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'], default: '3:2' },
      quality: { value: 'level', choices: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'low' },
      size: { value: 'size', choices: ['1k', '2k', '4k'], default: '1k' }, transparent: {},
      ref: { value: 'path', path: 'picture', repeat: true }, mask: { value: 'path', path: 'picture' }, markup: { value: 'path', path: 'picture' },
      format: { value: 'format', choices: ['png', 'gif', 'svg'], default: 'png' },
      frames: { value: 'n', min: 2, max: 16, integer: true, default: 9 }, 'frame-ms': { value: 'ms', min: 20, max: 2000, integer: true, default: 200 } },
  },
  video: {
    help: 'Make one video clip. Give --prompt, or for Kling 4.5 Preview a first or last frame or both. Kling makes 3–45 s at 480p by default, or 1080p. To finish its 480p draft in 1080p on the same account, give only --draft <project clip> and a new --out. This costs another run. --resolution 480p to 4K, as the model makes them (720p, or its nearest, when not asked): a bigger one costs more. Returns src, dur, its size and preview frames. It spends a lot: the person confirms it in Studio first (--yes when they already agreed). The same request again returns the same clip; --force makes a new one. A person who speaks on screen speaks in the clip, the voice and the lips made together, never a voice laid over a clip made without it: write the words in the prompt, in quotes, and keep the clip\'s own sound (--voice gives a recording of whose voice it is, the same across clips); or give a recording with --audio and the lips follow it word for word (only at fal, with the person\'s own fal key, never with OpenFilm\'s service: omnihuman-v2 or kling-avatar-v2 from a picture of the person, --first-frame; sync-3 for a clip, --video). --video makes it from a clip in the project, trimmed to the part to make again (references/ is the place for another\'s footage); what it keeps is the model\'s way, chosen with --model: at fal, kling-o3-edit changes what the prompt names and keeps the rest; kling-o3-reference makes a new clip with its camera and motion; seedance-2.0 takes it as a reference (@Video1 in the prompt); luma-ray-3.2 redraws it, its performance kept; minimax-h3-max-recast puts the people of --input-reference in place of its own, one picture each; at OpenRouter, Seedance, HeyGen Video and Muse Video 2 take it as a reference too, given a web address (OpenFilm\'s service gives one; your own key cannot); at Google and OpenRouter, gemini-omni-1.2-flash edits it as the prompt says, or continues it when the prompt asks (a clip of 15 s at most to edit, 30 s in all once continued; --duration: the 3 to 10 s a continuation adds, else the clip\'s own length).',
    dir: 'assets/video', timeoutSec: 1200,
    options: { out, prompt: { value: 'text' }, draft: { value: 'path', path: 'clip' }, force: {}, duration: { value: 'seconds', min: 1, max: 45, integer: true, default: 5 },
      resolution: { value: 'size', choices: ['360p', '480p', '720p', '768p', '1080p', '2K', '4K'] },
      'aspect-ratio': { value: 'ratio', choices: ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9', '9:21', '3:2', '2:3', 'adaptive'] },
      'first-frame': { value: 'path', path: 'picture' }, 'last-frame': { value: 'path', path: 'picture' },
      'input-reference': { value: 'path', path: 'picture', repeat: true }, video: { value: 'path', path: 'clip', repeat: 'many' },
      audio: { value: 'path', path: 'speech' }, voice: { value: 'path', path: 'speech', repeat: 'many' } },
  },
  'web-search': {
    help: 'Search the web (up to 3 --query at once). Returns the pages that match: title, URL and an excerpt of each. web-fetch reads a whole page.',
    timeoutSec: 120,
    options: { query: { value: 'text', required: true, repeat: true },
      objective: { value: 'one to three sentences on what the search is for', optIn: true } },
  },
  'web-fetch': {
    help: 'Read public web pages (up to 3 --url at once): each page\'s text is saved as Markdown. Returns its path, title and how it starts.',
    dir: 'assets/fetch', timeoutSec: 120,
    options: { url: { value: 'url', required: true, repeat: true } },
  },
  call: {
    help: 'A request to one of the person\'s own services (below): how to call it is in the person\'s words or the service\'s docs. Studio adds its key as Authorization: Bearer, or where you write {key} (a --header, the --path\'s query), as the docs say; you never see the key. Its answer comes back as it is: text or JSON here, a file saved under assets/<service>/. What it means is yours to read.',
    timeoutSec: CALL_TIMEOUT_SEC,
    options: { service: { value: 'id', required: true }, path: { value: '/path', default: '/' },
      method: { value: 'method', choices: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }, json: { value: 'json' },
      form: { value: 'name=value', repeat: true }, file: { value: 'name=path', repeat: true }, body: { value: 'path' },
      header: { value: 'Name: value', repeat: true }, out: { value: 'name' } },
  },
});

/** Listed only for an agent without web tools of its own (see the top). */
export const WEB_VERBS = ['web-search', 'web-fetch'];

/** Where the person connects a service and picks its models, said the same way everywhere. */
export const WHERE_TO_CONNECT = 'In Studio, the OpenFilm logo at the top left opens Settings: under Services the person chooses the model '
  + 'for each kind of media, and connects its service there (signing in, or with their own key).';
/** The services that make `verb`, by name: "fal.ai, Google or OpenAI". @param {string} verb */
const makers = (verb) => {
  const names = listProviders().filter((p) => /** @type {readonly string[]} */ (p.verbs).includes(verb)).map((p) => p.name).sort((a, b) => a.localeCompare(b));
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] ?? 'no service here makes it yet';
};
/* Starting another paid take while a matching request is pending is an explicit choice. */
for (const kind of ['tts', 'sts', 'sfx', 'music', 'image', 'video', 'cutout', 'asr']) VERBS[kind].options.fresh = {};

/** What is not connected here, which services make each, and where the person connects one. @param {string[]} verbs */
const notConnected = (verbs) => `Not connected here: ${verbs.map((v) => `${v} (${makers(v)})`).join(', ')}. `
  + `Each works only once the person connects a service that makes it. ${WHERE_TO_CONNECT}`;
/** What is said when the service the person chose for `verb` makes it no more, or OpenFilm has not said yet what it makes; else null. @param {string} verb @param {import('./keys.mjs').ProviderSettings} settings */
const choiceGone = (verb, settings) => {
  const kind = kindOf(verb);
  const chosen = listProviders().find((p) => p.id === settings.use[kind]);
  if (!chosen || /** @type {readonly string[]} */ (chosen.verbs).includes(kind)) return null;
  const instead = 'Nothing is sent, and no other service is used in its place.';
  if (chosen.id === 'openfilm' && !chosen.verbs.length) return `The person chose ${chosen.name} for ${WORDS[kind] ?? kind}, and its service cannot be reached now. ${instead} Try again later, or tell the person.`;
  return `The person chose ${chosen.name} for ${WORDS[kind] ?? kind}, and it does not make that now. ${instead} Stop and tell the person to choose another model. ${WHERE_TO_CONNECT}`;
};
/** Whether any of the services, connected or not, can make `verb`. */
const offered = (/** @type {string} */ verb) => listProviders().some((p) => /** @type {readonly string[]} */ (p.verbs).includes(verb));
/** The whole of `openfilm media get` when nothing is connected. */
const nothing = () => 'Nothing is connected for media here: each kind works only once the person connects a service that makes it (below). '
  + 'Until then, take what OpenFilm\'s own library has (its verbs are free and need nothing connected), make sound and pictures in code, '
  + 'or use a service the person has a key for (with its API docs), and save them under assets/. '
  + `\`openfilm media get <what> --help\` shows what one kind takes (${Object.keys(VERBS).filter((v) => !WEB_VERBS.includes(v) && offered(v)).join(', ')}).`;

/** What `call` says when the person has added no service of their own. */
const NO_OWN_SERVICES = 'The person has added no services of their own. In Studio, the OpenFilm logo at the top left opens Settings: '
  + 'they add one under Services (its address, its key if it takes one, and what it does).';

/** Each kind of media, in words (finding voices is part of voice-over). */
const WORDS = /** @type {Record<string, string>} */ ({
  tts: 'voice-over', sts: 'voice changing', music: 'music', sfx: 'sound effects', asr: 'transcripts', cutout: 'backgrounds taken out', image: 'images', 'image-search': 'image search', 'video-search': 'video search',
  video: 'video', translate: 'subtitle translation', 'web-search': 'web search',
});
/**
 * The media services `get` can use, by name (none comes first), what each makes, and where the person connects them:
 * those used with the person's own key, those open to everyone, then those on their own computer (Local services, their
 * ComfyUI), named only while they can run (a model installed, a workflow added).
 */
export const services = () => {
  const listed = (/** @type {Provider[]} */ all) => all
    .map((p) => ({ name: p.name, makes: p.verbs.filter((v) => WORDS[v]).map((v) => WORDS[v]).join(', ') }))
    .filter((p) => p.makes)
    .sort((a, b) => a.name.localeCompare(b.name)).map((p) => `${p.name} (${p.makes})`).join(', ');
  const all = listProviders();
  const open = listed(all.filter((p) => !p.ready && takesNoKey(p)));
  const own = listed(all.filter((p) => p.ready?.()));
  return `Media services, each used with the person's own key: ${listed(all.filter((p) => !takesNoKey(p)))}. `
    + `${open ? `Free, open to everyone, connected with no key: ${open}. ` : ''}`
    + `${own ? `On the person's own computer, free, with no key: ${own}. ` : ''}${WHERE_TO_CONNECT} ${ADD_ONE()}`;
};

/**
 * How a service that is not built in is added: a provider module of its own, read like the built-in ones, which
 * imports what services share from the public module (OpenFilm's own import it as `openfilm/service`) by its address.
 */
const ADD_ONE = () => `A service not listed is added as a provider: ${join(addedDir(), '<id>', 'provider.mjs')}, whose default export is `
  + `service({ ... }) imported from ${new URL('./providers/service.mjs', import.meta.url).href} (OpenFilm's own services import it as openfilm/service), `
  + `as ${fileURLToPath(new URL('./providers/contract.mjs', import.meta.url))} says and OpenFilm's own services do (each a plugin of ${pluginsDir()}: <id>/<id>.mjs), `
  + 'written from the service\'s API docs. It never has the key: it names the hosts its key goes to (key.hosts) and writes {key} where the docs put it '
  + '(a header, the address), and its requests go through ctx.door (call does). Once the person adds its key in Settings → Services, it makes media like the others, on the canvas too. '
  + 'A model server on the person\'s own computer or network (a local video model\'s API, an all-in-one package) takes no key: give its provider `ready: () => true` '
  + 'and call its address with fetch; it is connected at once, free, and its models are on the canvas. ComfyUI needs no provider: the person adds a workflow '
  + 'exported from it (Workflow → Export (API)) in Settings → Services → ComfyUI, and each is a model (--via comfyui). '
  + 'For ComfyUI tts use --via comfyui --text without --voice. The workflow supplies its own voice. Try it with `openfilm media get <verb> --via <id>`.';

/** How long the person has to answer a question about spending. */
const ASK_WAIT_MS = 15 * 60_000;
/** The most a file sent to a provider may be (a recording's speech, a frame). */
const MAX_INPUT_BYTES = 48 << 20;
/** Receipt fields about money: the person sees what was spent on the provider's own page, the agent sees what landed. */
const BILLING = new Set(['budget', 'balance', 'spent', 'plan', 'planName', 'price', 'prices', 'usd', 'cost', 'costUsd', 'charged']);

/** Why a get did not run; `code` is the CLI's exit status (2: not a project or a wrong command, 1: it did not run). */
export class GetError extends Error {
  /** @param {string} message @param {1 | 2} [code] @param {'balance'} [reason] why it did not run, for a page to say in its own words */
  constructor(message, code = 1, reason) {
    super(message);
    this.code = code;
    this.reason = reason;
  }
}
const usage = (/** @type {string} */ message) => new GetError(message, 2);

/* ── options ─────────────────────────────────────────────────────────────── */

/** An option as the help writes it: `--out <name>`, `[--n <n>]`. @param {string} name @param {Option} o */
export function flagHelp(name, o) {
  const flag = o.value ? `--${name} <${o.choices ? o.choices.join('|') : o.value}>` : `--${name}`;
  return o.required ? flag : `[${flag}]`;
}

/**
 * `--out` as a name: one given with a folder or an extension (vo/1, assets/audio/vo/intro.mp3) is taken by its name, as
 * a kind's files land in its own folder with the extension the service gives (an agent's `--out vo/1` was refused, and
 * it asked again). One whose path leaves the project is refused before (outLeaves). @param {string} out
 */
export const outName = (out) => (/[\\/]|\.[a-z0-9]{2,4}$/i.test(out) ? out.split(/[\\/]/).filter(Boolean).pop()?.replace(/\.[a-z0-9]{2,4}$/i, '') || out : out);

/**
 * Whether `--out`, read as a path in the project at `root`, leaves it (`../outside`, `vo/../../outside`, `/tmp/outside`,
 * `C:\outside`): refused before any service is asked, never taken by its name (outName), as it asks for a file where
 * nothing lands. `\` is a folder's separator here as on Windows.
 * @param {string} root @param {string} out
 */
export function outLeaves(root, out) {
  const rel = relative(resolve(root), resolve(root, out.replace(/\\/g, '/')));
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

const OUT_IS_A_NAME = '--out is a name, without a folder or an extension, up to 120 characters valid on macOS, Windows and Linux (e.g. --out intro)';

/**
 * The verb's options from what the CLI sent (`{ name: string | true | (string | true)[] }`): known, typed, checked and
 * with their defaults. Paths must be files of the project of the right kind. Throws a GetError (exit 2) saying what is
 * wrong.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} given @param {string} [via]
 */
export async function checkArgs(root, verb, given, via) {
  /* the services, from their plugins, before any is named or chosen */
  await servicesReady();
  const spec = VERBS[verb];
  if (!spec) throw usage(`there is no ${verb || 'verb'}; there is ${Object.keys(VERBS).join(', ')}`);
  /** @type {Record<string, unknown>} */
  const args = {};
  for (const [flag, raw] of Object.entries(given)) {
    const name = spec.options[flag] ? flag : Object.keys(spec.options).find((n) => spec.options[n].alias === flag);
    if (!name) {
      // Only look up the provider when usage depends on it and the caller needs help.
      const provider = Object.values(spec.options).some((o) => o.optIn)
        ? await chooseProvider(/** @type {Verb} */ (verb), { via }).catch(() => null) : null;
      const all = Object.entries(shownOptions(spec.options, provider, verb)).map(([n, o]) => flagHelp(n, o)).join(' ');
      throw usage(`${verb} has no --${flag}; it takes ${all}`);
    }
    const option = spec.options[name];
    const values = Array.isArray(raw) ? raw : [raw];
    if (values.length > 1 && !option.repeat) throw usage(`--${name} is given once`);
    if (!option.value) {
      if (values.some((v) => v !== true && v !== 'true')) throw usage(`--${name} takes no value`);
      args[name] = true;
      continue;
    }
    const typed = values.map((v) => {
      if (typeof v !== 'string' || !v.trim()) throw usage(`--${name} needs a value: ${flagHelp(name, option)}`);
      if (option.choices && !option.choices.includes(v)) throw usage(`--${name} is one of ${option.choices.join(', ')}`);
      if (option.min === undefined) return v;
      const n = Number(v);
      if (!Number.isFinite(n) || (option.integer && !Number.isInteger(n)) || n < option.min || n > /** @type {number} */ (option.max)) {
        throw usage(`--${name} is ${option.integer ? 'a whole number' : 'a number'} from ${option.min} to ${option.max}`);
      }
      return n;
    });
    args[name] = option.repeat === true || typed.length > 1 ? typed : typed[0];
  }
  for (const [name, option] of Object.entries(spec.options)) {
    if (args[name] === undefined && option.default !== undefined) args[name] = option.default;
    // A ComfyUI speech workflow contains its own speaker or reference recording.
    if (verb === 'tts' && via === 'comfyui' && name === 'voice') continue;
    if (args[name] === undefined && option.required) throw usage(`${verb} needs ${flagHelp(name, option)}`);
  }
  if (typeof args.out === 'string') {
    if (outLeaves(root, args.out)) throw usage(`--out ${JSON.stringify(args.out)} leaves the project. ${OUT_IS_A_NAME}`);
    args.out = outName(args.out);
  }
  if (args.out !== undefined && (!isOutputName(args.out) || /\.[a-z0-9]{2,4}$/i.test(args.out))) throw usage(OUT_IS_A_NAME);
  for (const [name, option] of Object.entries(spec.options)) {
    if (!option.path || args[name] === undefined) continue;
    for (const rel of /** @type {string[]} */ ([args[name]].flat())) await projectFile(root, verb, rel, name, option.path);
  }
  if (typeof args.from === 'number' && typeof args.to === 'number' && !(args.to - args.from >= STS_LEAST_S)) throw usage(`--to comes at least ${STS_LEAST_S} s after --from`);
  if (verb === 'video') {
    if (args.draft && Object.keys(given).some((name) => name !== 'draft' && name !== 'out')) throw usage('Give only --draft and --out to finish a draft.');
    if (!args.prompt && !args.draft && !args['first-frame'] && !args['last-frame']) throw usage('video needs --prompt <text>');
  }
  if (args['first-frame'] && args['input-reference']) throw usage('--first-frame and --input-reference do not go together');
  return args;
}

/** A file of the project the option names, of the kind it wants. @param {string} root @param {string} verb @param {string} rel @param {string} name @param {'speech' | 'picture' | 'clip'} want */
async function projectFile(root, verb, rel, name, want) {
  let abs;
  try { abs = readable(root, rel); } catch { throw usage(`--${name} ${rel} is not a path inside the project`); }
  if (!(await stat(abs).catch(() => null))?.isFile()) throw usage(`--${name} ${rel} is not in the project`);
  const kind = clipKind(rel);
  if (want === 'speech' ? kind !== 'sound' && kind !== 'video' : want === 'clip' ? kind !== 'video' : kind !== 'still') {
    throw usage(`--${name} wants ${want === 'speech' ? 'a sound or video file' : want === 'clip' ? 'a video file' : 'a picture'}; ${basename(rel)} is not one`);
  }
  /* a recording's transcript is written beside it, and files and folders starting with a dot are the tools' (.git);
     `..` is not one: a timeline names the recordings of the project around it so (`../../assets/a.wav`) */
  if (want === 'speech' && relative(root, abs).split(sep).some((part) => part !== '..' && part.startsWith('.'))) {
    throw usage(`--${name} ${rel} belongs to the tools (a name starting with a dot), and its transcript would go beside it: copy it elsewhere in the project first`);
  }
  /* nor beside one in a linked folder, where nothing is written: said before the service is asked, and paid. Only the
     transcript of `asr` goes there: a voice changed or a picture made to speak is a file of the project's own */
  if (verb === 'asr' && want === 'speech') {
    try { inside(root, transcriptPath(rel)); } catch { throw usage(`--${name} ${rel} is in a linked folder, and its transcript would go beside it: copy it into the project first`); }
  }
}

/* ── running ─────────────────────────────────────────────────────────────── */

/**
 * The question asked in Studio: 'allow', 'deny', 'timeout', or null when no page shows the project.
 * @typedef {'allow' | 'deny' | 'timeout' | { feedback: string }} SpendAnswer
 * @typedef {(spend: Spend) => Promise<SpendAnswer | null>} Ask
 */

/**
 * What the person is told in Studio, without a question: a provider whose account has no balance left for a run.
 * @typedef {{ kind: 'balance', provider: string, providerId: string }} Notice
 */

/**
 * Run `verb` for the project at `root` and land what it makes. Resolves with the receipt for the agent; throws a
 * GetError (or a provider's own Error) saying why it did not run.
 * `model`: the provider's model for this run, instead of the person's choice for this kind of media.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} given
 * `tell`: says a Notice to the person in Studio. `made`: told once how the files it landed were made is on record.
 * @param {{ via?: string, model?: string, yes?: boolean, ask?: Ask, tell?: (notice: Notice) => void, made?: (root: string) => void, signal?: AbortSignal, recoverOnly?: boolean }} [options] `recoverOnly`: only collect a run already taken (pendingRuns), never start one
 */
export async function runGet(root, verb, given, { via, model, yes = false, ask, tell, made, signal = new AbortController().signal, recoverOnly = false } = {}) {
  const args = await checkArgs(root, verb, given, via);
  const fresh = args.fresh === true;
  delete args.fresh;
  if (verb === 'call') {
    const { custom } = await providerSettings();
    const service = custom.find((s) => s.id === args.service);
    if (!service) throw usage(custom.length ? `There is no service ${args.service}: there is ${custom.map((s) => s.id).join(', ')}` : NO_OWN_SERVICES);
    const { service: _, ...rest } = args;
    try { return await callService(root, service, /** @type {Parameters<typeof callService>[2]} */ (rest), signal); }
    catch (e) { throw /** @type {{ status?: number }} */ (e)?.status === 400 ? usage(/** @type {Error} */ (e).message) : e; }
  }
  if (verb === 'asr' && args.force !== true && await transcriptIsCurrent(root, String(args.src))) {
    return show(await speechReceipt(root, 'asr', String(args.src), { skip: true, note: 'It has a transcript already, made since the file last changed (--force makes it again).' }));
  }
  const settings = await providerSettings();
  /* music and sound effects: their runs are recorded, and the free library is there instead */
  const audio = verb === 'music' || verb === 'sfx';
  /* turned off by the person (listing voices is voice-over's: keys kindOf) */
  const offKind = kindOf(verb);
  if (settings.use[offKind] === '' && !recoverOnly) {
    const instead = offKind === 'music' || offKind === 'sfx' ? ' Use the project\'s existing audio or the free library.'
      : offKind === 'tts' || offKind === 'sts' ? ' Use recordings already in the project, or ones the person gives.'
        : ' Use what is already in the project, or what the person gives.';
    throw new GetError(`Turned off by the person: ${WORDS[offKind] ?? offKind} is off in Settings → Services (None is chosen).${instead} Only the person can turn it back on.`);
  }
  /* one voice given once is that voice; a private one may be named as Studio showed it, by its uid or by its name */
  if (verb === 'tts' && Array.isArray(args.voice) && args.voice.length === 1) args.voice = args.voice[0];
  if ((verb === 'tts' || verb === 'sts') && typeof args.voice === 'string' && args['voice-sample'] === undefined) args.voice = privateVoiceAlias(args.voice, voiceAssets());
  const privateVoice = verb === 'tts' && typeof args.voice === 'string' && args.voice.startsWith('my:');
  /* a voice of OpenFilm's service is its recording, sent with the run under SAMPLE_INPUT; --voice keeps its name */
  let sampleOf = '';
  if (verb === 'tts' && typeof args.voice === 'string' && args.voice.startsWith('my:')) {
    const voice = await privateVoiceForSpeech(args.voice, settings);
    if (via && via !== voice.provider) throw usage('This private voice must use the service connection it belongs to.');
    if (model && !voice.models.includes(model)) throw usage('This model does not support the selected private voice.');
    via = voice.provider;
    model ??= voice.models[0];
    if (voice.provider === 'openfilm') { args['voice-sample'] = SAMPLE_INPUT; sampleOf = join(voiceFolder(voice.uid), 'sample.wav'); }
    else args.voice = voice.voiceId;
    args.language = voice.language;
  }
  /* a voice changed into one of the person's own: its recording goes with the run (SAMPLE_INPUT), cloned by the
     service that changes it, with their own key or OpenFilm's; --voice keeps its name */
  if (verb === 'sts' && typeof args.voice === 'string' && args.voice.startsWith('my:')) {
    const uid = args.voice.slice(3);
    const voice = voiceAssets().find((v) => v.uid === uid);
    if (!voice || voice.status !== 'ready') throw usage('This private voice no longer exists or is not ready: choose another voice in the library.');
    args['voice-sample'] = SAMPLE_INPUT;
    sampleOf = join(voiceFolder(voice.uid), 'sample.wav');
    if (voice.language) args.language = voice.language;
  }
  /* A provider draft belongs to the service that made it, even if the default has changed.
     Only the provider gets the draft id. The public request and the inspector use the project path. */
  let draft;
  if (verb === 'video' && typeof args.draft === 'string') {
    draft = await videoDraft(root, args.draft);
    if (!draft) throw usage('--draft needs an original Kling 4.5 Preview 480p draft from this project.');
    if ((via && via !== draft.via) || (model && model !== draft.model && !(via === undefined && model === 'fal/kling-4.5-preview'))) {
      throw usage('--draft needs the same Kling 4.5 Preview service that made the clip.');
    }
    if (!recoverOnly && draft.expiresAt <= Date.now()) throw usage('This Kling draft has expired.');
    if (String(args.out).normalize('NFC').toLowerCase() === outName(args.draft).normalize('NFC').toLowerCase()) {
      throw usage('Give the final clip a different --out to keep the draft.');
    }
    via = draft.via;
    model = draft.model;
    args.duration = draft.seconds;
    args.resolution = '1080p';
    if (draft.prompt) args.prompt = draft.prompt;
  }
  /* a model named by its key with no --via (`elevenlabs/eleven_v4`, as Studio's model tags name them): its first ready
     way, the person's own key before their credits (providers/catalog.mjs) */
  if (model !== undefined && via === undefined) {
    const byKey = runOfKey(verb, model, settings);
    if (byKey?.via) { via = byKey.via; model = byKey.model || undefined; }
    else if (byKey) throw usage(`${byKey.entry.name} cannot be made now: connect ${byKey.entry.ways.map((w) => listProviders().find((p) => p.id === w.via)?.name ?? w.via).join(' or ')} in Studio's Settings → Services.`);
  }
  /* `--via` names one: when it cannot, it says why (no such provider, not this verb, no key) */
  let provider = await chooseProvider(/** @type {Verb} */ (verb), { via: via ?? null, settings, recoverOnly }).catch((e) => {
    throw usage(audio ? `${e.message} Stop and tell the person before using another service.` : e.message);
  });
  if (!provider) {
    const gone = via === undefined ? choiceGone(verb, settings) : null;
    if (gone) throw new GetError(gone);
    if (audio) throw new GetError(`${notConnected([verb])} Tell the person, or use the free library.`);
    throw new GetError(`${notConnected([verb])} Tell the person. Until then, make it in code, or use a service the person has a key for (with its API docs), and save it under assets/.`);
  }

  /* an opt-in option goes only to a provider that takes it: for any other it is dropped, and its request is as before */
  for (const [name, option] of Object.entries(VERBS[verb].options)) {
    if (option.optIn && !takes(provider, verb, name)) delete args[name];
  }

  if (verb === 'sts' && sampleOf && provider.id !== 'openfilm' && !provider.clones) {
    throw usage(`${provider.name} cannot change a voice into one of the person's own voices: choose one of its voices (\`openfilm media get voice --via ${provider.id}\`).`);
  }
  /* the part of the recording a voice is changed in, as it is sent (voicePart) */
  const speech = verb === 'sts' ? await voicePart(root, args, signal) : null;
  /* the model named for this run: one the provider has for this kind of media */
  const kind = /** @type {Verb} */ (kindOf(verb));
  let offered = provider.models?.[kind] ?? [];
  if (model !== undefined && !offered.some((m) => m.id === model)) {
    throw usage(offered.length ? `--model is one of ${offered.map((m) => m.id).join(', ')} with ${provider.name}` : `${provider.name} names no models for ${verb}`);
  }
  let runModel = model ?? chosenModel(settings, provider, verb);
  /* two voices are a dialogue: spoken by the model that speaks one, and only it (one voice never is) */
  if (verb === 'tts') {
    const voices = (Array.isArray(args.voice) ? args.voice : [args.voice]).flatMap((v) => String(v ?? '').split('+')).filter(Boolean);
    if (voices.length > 2) throw usage('--voice: one voice, or two for a dialogue.');
    const dialogue = offered.find((m) => /** @type {{ dialogue?: boolean }} */ (m).dialogue);
    if (voices.length === 2) {
      if (!dialogue) throw usage(`${provider.name} speaks no dialogue of two voices: Doubao does (--via doubao, or OpenFilm).`);
      args.voice = voices.join('+');
      runModel = dialogue.id;
    } else if (offered.find((m) => m.id === runModel && /** @type {{ dialogue?: boolean }} */ (m).dialogue)) {
      const single = offered.find((m) => !/** @type {{ dialogue?: boolean }} */ (m).dialogue);
      if (!single || model !== undefined) throw usage(`--model ${runModel} speaks a dialogue: give it two voices.`);
      runModel = single.id;
    }
  }
  /* one voice is spoken by a model that has it: another service's voice goes to that service's model, a name or an id
     cut short becomes the voice's id, and a voice no model here can speak stops the run before it is sent */
  let voiceNote = '';
  if (verb === 'tts' && !privateVoice && typeof args.voice === 'string' && !args.voice.includes('+') && args['voice-sample'] === undefined) {
    const voices = /** @type {{ voices: import('./voice-route.mjs').LibraryVoice[] }} */ (libraryVoices()).voices;
    let routed = routeVoice({ voice: args.voice, provider, model: runModel, named: model !== undefined, offered, chosen: settings.model.tts, voices });
    /* another service's voice, with neither --via nor --model named: that service, when the person has connected it */
    if ('refuse' in routed && routed.service && via === undefined && model === undefined) {
      const other = await chooseProvider(/** @type {Verb} */ (verb), { via: routed.service, settings, recoverOnly }).catch(() => null);
      const speaks = other?.models?.[kind] ?? [];
      const to = speaks.find((m) => !m.dialogue && /** @type {{ clones?: string }} */ (m).clones !== 'only')?.id;
      const again = other && to ? routeVoice({ voice: args.voice, provider: other, model: to, named: false, offered: speaks, voices }) : null;
      if (other && again && !('refuse' in again)) {
        routed = { ...again, note: `--voice ${args.voice} is ${routed.called}, which ${provider.name} cannot speak: spoken by ${to} with ${other.name}, connected in Settings.` };
        provider = other;
        offered = speaks;
      }
    }
    if ('refuse' in routed) throw usage(routed.refuse);
    args.voice = routed.voice;
    runModel = routed.model ?? runModel;
    voiceNote = routed.note ?? '';
  }
  const videoSpec = verb === 'video' ? (offered.find((m) => m.id === runModel) ?? offered[0])?.spec : undefined;
  if (verb === 'video') {
    if (isKlingPreview(provider.id, runModel)) {
      if (Number(args.duration) < 3) throw usage('Kling 4.5 Preview needs --duration 3 to 45.');
      args.resolution ??= '480p';
      if (args.resolution !== '480p' && args.resolution !== '1080p') throw usage('Kling 4.5 Preview needs --resolution 480p or 1080p.');
      if (args.video || args.voice || args['input-reference']) throw usage('Kling 4.5 Preview takes a prompt, a first or last frame, or a draft.');
    } else {
      if (args['last-frame'] && !args['first-frame']) throw usage('--last-frame needs --first-frame');
      if (!args.prompt) throw usage('video needs --prompt <text>');
      if (Number(args.duration) > 30) throw usage('--duration for this model is at most 30 seconds.');
    }
    for (const [flag, count] of /** @type {const} */ ([['video', videoSpec?.clip], ['voice', videoSpec?.voice]])) {
      const files = args[flag];
      const max = typeof count === 'number' ? count : 1;
      if (Array.isArray(files) && files.length > max) throw usage(`--${flag} accepts up to ${max} inputs with this model.`);
    }
    /* a recording the lips follow, asked of a model of OpenFilm's service that makes none: said before the person is asked to
       approve it, and nothing is sent (the service refuses it too, before its charge) */
    if (typeof args.audio === 'string' && provider.id === 'openfilm' && videoSpec?.needs !== 'audio') {
      const speaks = offered.filter((m) => m.spec?.needs === 'audio').map((m) => m.id);
      throw usage(`--audio: ${(offered.find((m) => m.id === runModel) ?? offered[0])?.name ?? 'this model'} cannot make lips follow a recording word for word. ${speaks.length ? `Use --model ${speaks.join(' or ')}`
        : 'No model of OpenFilm\'s service does: that takes the person\'s own fal key (--via fal --model omnihuman-v2 or kling-avatar-v2)'}, `
        + 'or write the words in the prompt, in quotes, and the person speaks them; --voice gives a recording of whose voice it is. Nothing was made or charged.');
    }
  }

  const spec = VERBS[verb];
  const said = /** @type {string[]} */ (voiceNote ? [voiceNote] : []);
  /* OpenFilm's service may run a job up to 21 minutes, and its result is fetched after: wait longer than it can take.
     One on the person's own computer (Local services, their ComfyUI) takes what their machine takes: a clip on a home
     graphics card can take most of an hour, behind what else ComfyUI has queued */
  const waitSec = provider.id === 'openfilm' ? 50 * 60 : provider.ready ? 3 * 60 * 60 : spec.timeoutSec + 60;
  const clock = deadline(waitSec, signal);
  /** @param {Spend} spend */
  const approve = async (spend) => {
    if (yes) return;
    clock.pause();
    try { approved(ask ? await ask(spend) : null); } finally { clock.resume(); }
  };
  /* the person's key stays here: the run is given a door that puts it where the service says (providers/door.mjs) */
  const keyValue = providerKey(provider, settings)?.key ?? '';
  const ctx = {
    door: doorFor(provider, keyValue),
    model: runModel,
    root,
    signal: clock.signal,
    say: (/** @type {string} */ line) => { said.push(line); },
    read: (/** @type {string} */ path) => sampleOf && path === SAMPLE_INPUT ? readFile(sampleOf).then((b) => new Uint8Array(b))
      : speech && path === args.src ? Promise.resolve(speech)
      : readInput(root, path, verb === 'asr' && path === args.src, clock.signal, provider.speechFormat),
    /* what was asked, kept with a paid run's saved request: asked again from the project to recover it (pendingRuns) */
    about: { verb, args: Object.fromEntries(Object.entries(given).filter(([name]) => name !== 'fresh')), via: provider.id, model: runModel ?? null },
    /* only what was already taken is collected: a run never taken is not started (and paid) from here */
    ...(recoverOnly ? { recoverOnly: true, ...(provider.id === 'openfilm' ? {} : { patience: COLLECT_PATIENCE }) } : {}),
    ...(provider.id === 'openfilm' ? { fresh, openInput: async (/** @type {string} */ path) => {
      const made = speech && path === args.src ? speech : null;
      if (!made && (!sampleOf || path !== SAMPLE_INPUT)) return mediaInput(root, path, { speech: verb === 'asr' && path === args.src, signal: clock.signal });
      const bytes = made ?? new Uint8Array(await readFile(sampleOf));
      return { bytes, size: bytes.byteLength, version: createHash('sha256').update(bytes).digest('hex'), stream: () => new Blob([bytes]).stream() };
    } } : {}),
  };
  /* a job a provider takes on the person's own key (fal, OpenRouter, Volcengine) is kept as it is taken, and waited for
     again when the same run starts again after a restart: never submitted and paid twice (media-transfer.mjs) */
  let journal = null;
  let previousAudio = false;
  let submittedAudio = false;
  /* the service has taken the job (now, or before a restart) and it is written down: it may be paid for */
  let taken = false;
  /** @type {RunResult | undefined} */
  let result;
  try {
    /* one made on the person's own computer spends nothing: nothing to confirm */
    if (verb === 'video' && !yes && !provider.ready) {
      const words = typeof args.prompt === 'string' ? args.prompt : '';
      const named = (offered.find((m) => m.id === runModel) ?? offered[0])?.name ?? runModel;
      const sizes = videoSpec?.sizes ?? [];
      const requested = typeof args.resolution === 'string' ? args.resolution : undefined;
      const resolution = sizes.length === 1 ? sizes[0]
        : requested ?? videoSpec?.defaultResolution ?? (sizes.includes('720p') ? '720p' : undefined);
      /* A voice-driven clip follows the recording. A reference video can have a different length from the new clip. */
      const source = typeof args.audio === 'string' ? args.audio
        : typeof args.video === 'string' && videoSpec?.needs === 'clip' ? args.video : null;
      const from = source ? await mediaSeconds(root, source) : null;
      await approve({ kind: 'video', provider: provider.name, ...(named ? { model: named } : {}), seconds: from !== null ? Math.round(from) : Number(args.duration),
        ...(resolution ? { resolution } : {}),
        ...(words ? { prompt: words.length > 200 ? `${words.slice(0, 199).trimEnd()}…` : words } : {}) });
    }
    const ownAudio = audio && provider.id !== 'openfilm';
    if (resumable(provider.id, verb) || ownAudio) {
      const identity = { verb, args: { ...args, fresh: undefined }, model: runModel ?? null, inputs: await inputVersions(root, spec, args) };
      // Refuse a second submission if the original record is locked, damaged or past its deadline.
      const transfer = await mediaTransfer(root, clock.signal);
      if (!transfer) throw new GetError('Could not record this media request in the project. No generation was submitted.');
      journal = await transfer.request(`${provider.id}\0${keyTag(keyValue)}`, identity, fresh && !recoverOnly, ctx.about);
      const run = journal;
      taken = Boolean(run.reply?.job);
      Object.assign(ctx, { resume: run.reply?.job, checkpoint: async (/** @type {unknown} */ job) => { await run.remember({ job }); taken = true; } });
      if (ownAudio && run.resumed && !run.reply?.job) {
        previousAudio = true;
        throw new GetError(`An earlier ${provider.name} request may have been charged. Check the original outcome with the provider. Use --fresh only after the person explicitly asks for another take.`);
      }
      if (recoverOnly && !journal.reply?.job) {
        throw new GetError(`${provider.name} has no job of this run to collect with the key in use. Make it again to have it.`);
      }
    }
    submittedAudio = audio;
    const request = draft ? { ...args, draftId: draft.id, prompt: undefined } : args;
    result = await provider.run(/** @type {Verb} */ (verb), request, ctx);
    const files = await land(root, verb, args, result);
    if (verb === 'sts') await partTranscript(root, args, files);
    /* how each was made, kept with the project (media-made.mjs): a generated file's name says nothing of it */
    const noted = await noteMade(root, { verb, args, paths: Object.keys(spec.options).filter((name) => spec.options[name].path), via: provider.id, by: provider.name,
      model: runModel, files, index: result.index });
    if (noted) made?.(root);
    const credited = await addCredits(root, creditsOf(result.index, files)).catch(() => false);
    const receipt = { ...await receiptFor(root, verb, args, result.receipt), ...(credited ? { creditsIn: CREDITS_FILE } : {}) };
    await result.complete?.();
    await journal?.finish();
    const other = madeWith(provider, runModel, offered, settings, kind, verb);
    return [...said, show(other ? { ...receipt, madeWith: other } : receipt)].join('\n');
  } catch (e) {
    /* a job known to be over (refused, failed or gone at the provider) is let go; one cut off or never reached is kept,
       and so is one the service took whatever else went wrong (a gateway's 502, the file cut off or not saved) */
    const unknown = clock.signal.aborted || /** @type {{ unreached?: boolean, mediaUncertain?: boolean }} */ (e)?.unreached
      || /** @type {{ mediaUncertain?: boolean }} */ (e)?.mediaUncertain || /** @type {Error} */ (e)?.name === 'AbortError';
    const refusal = /** @type {{ status?: number, code?: string, rejected?: boolean }} */ (e);
    const status = refusal?.status ?? 0;
    const over = result === undefined && (refusal?.rejected === true
      || (status >= 400 && status < 500 && !NOT_OVER.has(status) && refusal?.code !== 'balance'));
    const uncertainAudio = submittedAudio && (unknown || (taken ? !over : result !== undefined ||
      (!refusal?.rejected && refusal?.code !== 'balance' && (!status || status === 408 || status >= 500))));
    const kept = taken && (unknown || !over);
    const collect = kept && journal ? collectAdvice(journal.expiresAt) : '';
    if (journal && !kept && !unknown && !previousAudio && !uncertainAudio) await journal.finish().catch(() => {});
    if (clock.timedOut() && !audio) throw new GetError(provider.id === 'openfilm'
      ? `OpenFilm did not deliver this within ${waitSec} s. The task may already be complete and paid. Run the same command to recover its original result; use --fresh only when the person intentionally wants another paid take.`
      : `${provider.name} did not finish within ${waitSec} s, so Studio stopped waiting. Nothing landed in the project; ${kept ? collect : 'try again later.'}`);
    /* a job it took is there to collect once the balance is */
    const [stopped, next] = kept ? [`${provider.name} took this run, but what it made is not here yet:`, `Stop and tell them; once that is done, ${collect}`]
      : ['This did not run:', 'Nothing was made. Stop and tell them; do not run it again until they say so.'];
    if (/** @type {{ code?: string, limit?: boolean }} */ (e)?.code === 'balance' && /** @type {{ limit?: boolean }} */ (e).limit) {
      throw new GetError(`${stopped} the ${provider.name} key reached the spending limit set on it. The person can raise or remove that limit where `
        + `the key was made (${provider.keysUrl})${kept ? '' : ', or use another key'}. ${next}`, 1, 'balance');
    }
    if (/** @type {{ code?: string }} */ (e)?.code === 'balance') {
      tell?.({ kind: 'balance', provider: provider.name, providerId: provider.id });
      throw new GetError(`${stopped} ${provider.name} doesn't have enough balance. The person can top it up at ${provider.billingUrl}`
        + `${kept ? '' : ', or switch to another service'}. ${next}`, 1, 'balance');
    }
    if (audio && submittedAudio) {
      const reason = e instanceof Error && e.message ? e.message : `${provider.name} did not return audio.`;
      const recovery = provider.id === 'openfilm' || resumable(provider.id, verb)
        ? 'Collect the original request if available.'
        : 'Check the original request with the provider.';
      throw new GetError(uncertainAudio
        ? `${reason} The request may already have been charged. ${recovery} Do not submit a new take or switch services without the person’s approval.`
        : `${reason} Tell the person and wait before trying again or switching services.`);
    }
    if (kept && !clock.signal.aborted) throw new GetError(`${errorText(e).trim().replace(/[^.!?]$/, '$&.')} ${provider.name} took this run and may charge for it; ${collect}`);
    throw e;
  } finally {
    await result?.cleanup?.();
    await journal?.release();
    clock.clear();
  }
}

/**
 * The paid runs of a project left pending (asked, never saved in it: Studio closed, the network gone), newest first:
 * what was asked, to say to the person and to ask again (recoverRuns) without paying again.
 * @param {string} root @returns {Promise<{ verb: string, out: string | null, via: string, created: number }[]>}
 */
export async function pendingRuns(root) {
  await servicesReady();
  const transfer = await mediaTransfer(root, new AbortController().signal);
  return (await transfer?.pending() ?? []).map(({ about, created }) => ({
    verb: String(about.verb ?? ''), out: typeof (/** @type {any} */ (about.args))?.out === 'string' ? /** @type {any} */ (about.args).out : null,
    via: String(about.via ?? ''), created,
  }));
}

/**
 * Ask each pending paid run again, as it was asked: the service (or the provider, on the person's key) gives back what
 * it made, never makes and charges it again. → what came back, and what did not (with why).
 * @param {string} root @param {{ made?: (root: string) => void, signal?: AbortSignal }} [options]
 */
export async function recoverRuns(root, { made, signal } = {}) {
  await servicesReady();
  const transfer = await mediaTransfer(root, signal ?? new AbortController().signal);
  const recovered = [], failed = [];
  for (const { about } of await transfer?.pending() ?? []) {
    const args = /** @type {Record<string, unknown>} */ (about.args ?? {});
    try {
      await runGet(root, String(about.verb), /** @type {any} */ (args), { via: String(about.via), ...(typeof about.model === 'string' ? { model: about.model } : {}), yes: true, recoverOnly: true, ...(made ? { made } : {}), ...(signal ? { signal } : {}) });
      recovered.push(typeof args.out === 'string' ? args.out : String(about.verb));
    } catch (e) {
      failed.push({ out: typeof args.out === 'string' ? args.out : String(about.verb), why: errorText(e) });
    }
  }
  return { recovered, failed };
}

/**
 * The providers that take a job on the person's own key and can be given it back (`resume`) after a restart: every
 * run of theirs, or only those named (Google runs only a video in the background, Alibaba Cloud a long transcription).
 * @type {Map<string, string[] | null>}
 */
const RESUMABLE = new Map([['fal', null], ['openrouter', null], ['volcengine', null], ['google', ['video']], ['dashscope', ['asr', 'sfx']]]);
const resumable = (/** @type {string} */ id, /** @type {string} */ verb) => RESUMABLE.has(id) && (RESUMABLE.get(id)?.includes(verb) ?? true);

/** Refusals that say nothing of the job asked after: the key not accepted now, a request too slow, too early or one too many. */
const NOT_OVER = new Set([401, 408, 425, 429]);

/** What the agent does about a run its service took and Studio has not saved. */
function collectAdvice(/** @type {number} */ expiresAt) {
  if (Date.now() >= expiresAt) return 'the recovery window has closed. Check the original job before authorizing another paid take with --fresh.';
  return `run the same command again before ${new Date(expiresAt).toISOString()} (24 hours from the original request), with the same service and key, to collect what it made without paying again. `
    + 'Another key or service, a new output name (as Make on the canvas gives) or --fresh makes and charges a new one.';
}

/** How long a service that is away is asked again while runs are collected, one after another, for someone who waits. */
const COLLECT_PATIENCE = 10_000;

/** A key's short, one-way tag: a record is the key's, without the key written anywhere. @param {string} key */
const keyTag = (key) => createHash('sha256').update(key).digest('hex').slice(0, 16);

/**
 * The project files a run reads, as they are now (size and time): the same run on changed files is another run.
 * @param {string} root @param {VerbSpec} spec @param {Record<string, unknown>} args
 */
async function inputVersions(root, spec, args) {
  const paths = Object.keys(spec.options).filter((name) => spec.options[name].path).flatMap((name) => [args[name]].flat())
    .filter((p) => typeof p === 'string');
  return Promise.all(paths.map(async (p) => {
    const info = await stat(join(root, String(p))).catch(() => null);
    return [p, info ? `${info.size}:${Math.round(info.mtimeMs)}` : null];
  }));
}

/**
 * When what made it is not the person's choice for this kind of media (Settings → Services: an agent's --via or
 * --model), the service and model that made it, said in its receipt (`madeWith`) for the agent to tell them; else null.
 * @param {import('./providers/contract.mjs').Provider} provider @param {string | undefined} model @param {{ id: string, name?: string }[]} offered
 * @param {import('./keys.mjs').ProviderSettings} settings @param {string} kind @param {string} verb
 */
function madeWith(provider, model, offered, settings, kind, verb) {
  const nameOf = (/** @type {string | undefined} */ id) => offered.find((m) => m.id === id)?.name ?? id;
  const now = madeNowWith(verb, settings);
  /* the same model run another way (their own key, or their credits) is still the one it is made with */
  if (now && !('off' in now) && now.key === keyOf(provider.id, model ?? '')) return null;
  return `Made by ${provider.name}${model ? ` with ${nameOf(model)}` : ''}, which is not the person's choice for this in Studio's Settings${now && !('off' in now) ? '' : ' (none is chosen)'}: say in your reply which model you used, and why.`;
}

/** Go on when the person said yes; otherwise say what the agent does now. @param {SpendAnswer | null} answer */
function approved(answer) {
  if (answer === 'allow') return;
  if (answer && typeof answer === 'object') {
    throw new GetError(`The person requested changes before generating the video: ${JSON.stringify(answer.feedback)}. This video was not submitted or charged. Revise the settings they asked to change and request confirmation for the new settings by running the revised command without --yes. If their request is unclear or the settings are unavailable, ask them first.`);
  }
  if (answer === null) {
    throw new GetError('A video clip is expensive, so the person confirms it first, and no Studio page is showing this project to ask them in. Ask the person; once they agree, run the same command again with --yes.');
  }
  if (answer === 'timeout') {
    throw new GetError('The person did not confirm this video clip in time, so it was not made. Carry on without it (a still picture or motion graphics instead) and mention it in one line.');
  }
  throw new GetError('The person chose not to make this video clip. Carry on without it (a still picture or motion graphics instead); do not run it again unless they ask.');
}

/**
 * A time limit that stops while the person is being asked (they may take minutes; the provider does not).
 * @param {number} seconds @param {AbortSignal} outer
 */
function deadline(seconds, outer) {
  const controller = new AbortController();
  let left = seconds * 1000, since = Date.now(), fired = false;
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const start = () => { since = Date.now(); timer = setTimeout(() => { fired = true; controller.abort(); }, Math.max(0, left)); };
  start();
  return {
    signal: AbortSignal.any([outer, controller.signal]),
    pause() { clearTimeout(timer); left -= Date.now() - since; },
    resume: start,
    clear() { clearTimeout(timer); },
    timedOut: () => fired,
  };
}

/**
 * The part of a recording a voice is changed in (`sts`), as it is sent: the sound of `--src` from `--from` to `--to`
 * (all of it without them), its `--track`th, mixed down to one channel, 16-bit PCM at STS_SPEECH_RATE in a WAV, and
 * exactly as long as the part, to the sample: what is made of it is as long, so it takes the part's place.
 * @param {string} root @param {Record<string, unknown>} args @param {AbortSignal} signal
 */
async function voicePart(root, args, signal) {
  const rel = String(args.src);
  const abs = readable(root, rel);
  const from = typeof args.from === 'number' ? args.from : 0;
  const whole = typeof args.to === 'number' ? null : await new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', abs], { timeout: 15_000, windowsHide: true }, (error, out) => {
      const seconds = Number(String(out).trim());
      done(!error && seconds > 0 ? seconds : null);
    });
  });
  if (typeof args.to !== 'number' && whole === null) throw usage(`Could not tell how long ${basename(rel)} is: give the part with --from and --to.`);
  const length = Math.round(((typeof args.to === 'number' ? args.to : /** @type {number} */ (whole)) - from) * 1000) / 1000;
  if (!(length >= STS_LEAST_S)) throw usage(`${basename(rel)} has less than ${STS_LEAST_S} s of sound from --from ${from}.`);
  if (length > STS_MOST_S) throw usage(`sts changes at most ${STS_MOST_S / 60} minutes at once (this part is ${Math.round(length / 60)}): give a part of it with --from and --to.`);
  const track = typeof args.track === 'number' ? args.track : 1;
  /** @type {Buffer} */
  const pcm = await new Promise((done, fail) => {
    execFile('ffmpeg', ['-nostdin', '-v', 'error', ...(from > 0 ? ['-ss', String(from)] : []), '-i', abs, '-t', String(length), '-map', `0:a:${track - 1}`, '-vn',
      '-ac', '1', '-ar', String(STS_SPEECH_RATE), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'],
    { signal, windowsHide: true, encoding: 'buffer', maxBuffer: (STS_MOST_S + 60) * STS_SPEECH_RATE * 2 }, (error, out, stderr) => {
      if (!error) return done(out);
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return fail(new GetError('Changing a voice needs ffmpeg (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg).'));
      if (signal.aborted) return fail(error);
      fail(new GetError(`Could not read sound ${track} of ${basename(rel)} to change its voice (${String(stderr).trim().split('\n').pop()?.slice(0, 160)}). Check that the file has sound there.`));
    });
  });
  if (!pcm.length) throw new GetError(`${basename(rel)} has no sound from ${from} s on.`);
  return wav(fitPcm(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), Math.round(length * STS_SPEECH_RATE)), STS_SPEECH_RATE);
}

/**
 * A changed voice's transcript: the recording's own words of the part it changes, at the same times in it (the words
 * are said where they were). Nothing when the recording has none.
 * @param {string} root @param {Record<string, unknown>} args @param {string[]} landed
 */
async function partTranscript(root, args, landed) {
  const made = landed.find((path) => clipKind(path) === 'sound');
  const read = made ? await readTranscript(root, String(args.src)).catch(() => null) : null;
  if (!made || !read) return;
  const fromMs = Math.round((typeof args.from === 'number' ? args.from : 0) * 1000);
  const toMs = typeof args.to === 'number' ? Math.round(args.to * 1000) : Infinity;
  const lines = read.lines.filter((l) => l.endMs > fromMs && l.startMs < toMs).map((l) => ({
    ...l,
    startMs: Math.max(0, l.startMs - fromMs),
    endMs: Math.min(toMs, l.endMs) - fromMs,
    ...(l.marks ? { marks: l.marks.filter((m) => m.startMs >= fromMs && m.startMs < toMs).map((m) => ({ ...m, startMs: m.startMs - fromMs })) } : {}),
  })).filter((l) => l.endMs > l.startMs);
  if (lines.length) await writeTranscript(root, made, { lines, ...(read.speaker ? { speaker: read.speaker } : {}), ...(read.cut ? { cut: true } : {}) });
}

/** A project file for a provider: as it is, or (`speech`) the sound alone, small. @param {string} root @param {string} rel @param {boolean} speech @param {AbortSignal} signal @param {'mp3'} [speechFormat] */
async function readInput(root, rel, speech, signal, speechFormat) {
  const abs = readable(root, rel);
  const bytes = speech ? await speechOf(abs, signal, speechFormat) : await readFile(abs);
  if (bytes.length > MAX_INPUT_BYTES) {
    throw new GetError(speech
      ? `${rel} is too long to transcribe in one go (${Math.round(bytes.length / 1e6)} MB of speech even compressed, about ${Math.round(bytes.length / 3000 / 3600)} hours). Split it into parts first.`
      : `${rel} is too large to send (${Math.round(bytes.length / 1e6)} MB); use a smaller picture.`);
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * The speech of a recording, as transcription needs it: mono, 16 kHz, low bitrate, in the same format as the file (its
 * name and extension go with it). An hour of video is gigabytes; its speech this way is about 11 MB.
 * @param {string} abs @param {AbortSignal} signal @param {'mp3'} [speechFormat]
 */
async function speechOf(abs, signal, speechFormat) {
  // A provider may require MP3 regardless of the source container. Stream it without temporary files.
  if (speechFormat === 'mp3') {
    return new Promise((done, fail) => {
      execFile('ffmpeg', ['-nostdin', '-v', 'error', '-i', abs, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-af', 'aresample=async=1:first_pts=0', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', 'pipe:1'],
        { signal, windowsHide: true, encoding: 'buffer', maxBuffer: MAX_INPUT_BYTES }, (error, out) => {
          if (error) return fail(new GetError('Could not prepare MP3 speech for transcription. Check the audio track, FFmpeg and recording length. No audio was uploaded.'));
          done(out);
        });
    });
  }
  const ext = extname(abs).toLowerCase();
  const format = ['.mp4', '.m4a', '.m4v', '.mov', '.3gp'].includes(ext) ? { codec: ['-c:a', 'aac', '-b:a', '32k'], f: 'mp4' }
    : ext === '.mp3' ? { codec: ['-c:a', 'libmp3lame', '-b:a', '32k'], f: 'mp3' }
    : ext === '.wav' ? { codec: ['-c:a', 'pcm_s16le'], f: 'wav' }
    : { codec: ['-c:a', 'libopus', '-b:a', '24k'], f: ext === '.webm' ? 'webm' : 'matroska' };
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-speech-'));
  const to = join(dir, `speech${ext || '.mka'}`);
  try {
    await new Promise((done, fail) => {
      execFile('ffmpeg', ['-y', '-v', 'error', '-i', abs, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', ...format.codec, '-f', format.f, to], { signal, windowsHide: true }, (error, _out, stderr) => {
        if (!error) return done(undefined);
        if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return fail(new GetError('Transcribing needs ffmpeg (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg).'));
        if (signal.aborted) return fail(error);
        fail(new GetError(`Could not read a sound track from ${basename(abs)} to transcribe it (${String(stderr).trim().split('\n').pop()?.slice(0, 160)}). Check that the file has sound.`));
      });
    });
    return await readFile(to);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Whether `abs` is inside `root` once links are followed: the nearest folder of it that is there decides. */
async function landsInside(/** @type {string} */ root, /** @type {string} */ abs) {
  const top = await realpath(root);
  for (let dir = dirname(abs); ; dir = dirname(dir)) {
    const real = await realpath(dir).catch(() => null);
    if (real) return real === top || real.startsWith(`${top}${sep}`);
    if (dirname(dir) === dir) return false;
  }
}

/** A path a provider may write: under assets/, with nothing odd in it. @param {unknown} path @returns {path is string} */
function landable(path) {
  return typeof path === 'string' && path.startsWith('assets/') && !/[\\\u0000-\u001f:]/.test(path)
    && !path.split('/').some((part) => !part || part === '.' || part === '..');
}

/** A row's word times, as `{ token, startSec, endSec? }` (rows carry `start` / `end`). @param {unknown} raw */
function wordsOf(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((w) => {
    if (!w || typeof w !== 'object' || typeof w.token !== 'string' || !w.token) return [];
    const start = Number(w.startSec ?? w.start), end = Number(w.endSec ?? w.end);
    return Number.isFinite(start) && start >= 0 ? [{ token: w.token, startSec: start, ...(Number.isFinite(end) && end >= start ? { endSec: end } : {}) }] : [];
  });
}

/**
 * Land what a provider made: its files under assets/ (nothing else, no `..`), and for speech, its transcript beside it
 * (transcripts.mjs): a voice-over's or a transcript's timed words, or a transcript's own text (a service that times no
 * words), its lines spread over the speech. A voice-over without word times gets none: `get asr` makes it.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} args @param {RunResult} result
 */
async function land(root, verb, args, result) {
  /** @type {string[]} */
  const landed = [];
  for (const file of result.files ?? []) {
    /* a file handed off by its address is the service's to fetch (RunContext.handOff): Studio never asks for one */
    if ((!('bytes' in file) && !('commit' in file)) || !landable(file?.path) || file.path.endsWith('.vtt')) continue;
    const abs = join(root, file.path);
    /* a link the project brings under assets/ is not written through to wherever it leads */
    if (!(await landsInside(root, abs))) continue;
    if ((await lstat(abs).catch(() => null))?.isSymbolicLink()) await rm(abs);
    await mkdir(dirname(abs), { recursive: true });
    if ('commit' in file) await file.commit(abs);
    else if ('bytes' in file) await writeFile(abs, file.bytes);
    landed.push(file.path);
    /* a sound or video made again under its name: the old take's subtitles go (its own are written below) */
    const kind = clipKind(file.path);
    if (kind === 'sound' || kind === 'video') await dropTranscripts(root, file.path);
  }
  if (result.files?.length && !landed.length) throw new Error('No generated file could be saved safely. The original request can be recovered; do not generate again.');
  if (verb !== 'tts' && verb !== 'asr') return landed;
  for (const row of result.index ?? []) {
    /* asr: beside the recording --src names, checked already (in the project, not the tools'); tts: beside the
       provider's file, under assets/ */
    const src = verb === 'asr' ? String(args.src) : row?.src;
    const words = wordsOf(row?.words);
    const text = typeof row.text === 'string' && row.text.trim() ? row.text : words.map((w) => w.token).join(' ');
    /* a voice-over's transcript needs its timed words; a transcript's own text is enough on its own */
    if ((verb === 'tts' && (!landable(src) || !words.length)) || !text) continue;
    const dur = Number(row.dur);
    const lines = spokenLines(text, words, Number.isFinite(dur) && dur > 0 ? dur * 1000 : undefined);
    if (!lines.length) continue;
    const speaker = typeof row.cast === 'string' && row.cast.trim() ? row.cast.trim() : undefined;
    await writeTranscript(root, src, { lines, ...(speaker ? { speaker } : {}) });
    if (verb === 'asr') break;
  }
  return landed;
}

/**
 * One thing a search found and the person picked (the Library's free footage, stock.mjs): got and landed as a run's
 * finds are, on record and with its credit. A look needs no choice of a service, and neither does taking what it showed.
 * @param {string} root @param {Provider} provider @param {Verb} verb @param {Record<string, unknown>} args @param {{ made?: (root: string) => void, signal: AbortSignal }} o
 */
export async function getFound(root, provider, verb, args, { made, signal }) {
  const result = await provider.run(verb, args, { door: doorFor(provider, providerKey(provider, await providerSettings())?.key ?? ''), root, signal, say: () => {}, read: (path) => readInput(root, path, false, signal) });
  try {
    const files = await land(root, verb, args, result);
    if (await noteMade(root, { verb, args, paths: [], via: provider.id, by: provider.name, files, index: result.index })) made?.(root);
    await addCredits(root, creditsOf(result.index, files)).catch(() => false);
    await result.complete?.();
    return { files, index: result.index };
  } finally { await result.cleanup?.(); }
}

/**
 * What was found where each thing has a licence of its own (a public collection, common.mjs Found): its credit, page and
 * licence, for the project's CREDITS.md. @param {RunResult['index']} index @param {string[]} landed
 */
function creditsOf(index, landed) {
  return (index ?? []).flatMap((row) => {
    const from = /** @type {{ credit?: string, license?: string, sourceUrl?: string } | undefined} */ (row?.from);
    if (!from?.credit || !from.license || typeof row.src !== 'string' || !landed.includes(row.src)) return [];
    return [{ of: row.src, says: [`${from.credit}.`, from.sourceUrl, /^https?:/.test(from.license) ? from.license : ''].filter(Boolean).join(' ') }];
  });
}

/**
 * The receipt as the agent reads it. Voice-over and transcripts say the same few things whoever made them: what was
 * said comes from the transcript, when there is one. What the provider sent beyond that stays out of the agent's way.
 * @param {string} root @param {string} verb @param {Record<string, unknown>} args @param {Record<string, unknown> | unknown[]} receipt
 */
async function receiptFor(root, verb, args, receipt) {
  const facts = Array.isArray(receipt) ? { results: receipt } : receipt ?? {};
  if (verb === 'video' && 'draftId' in facts) {
    const { draftId, ...visible } = facts;
    return visible;
  }
  if (verb !== 'tts' && verb !== 'asr') return facts;
  return speechReceipt(root, verb, String(verb === 'asr' ? args.src : facts.src ?? ''), facts);
}

/**
 * tts and asr receipts: the same fields, in the same order, every time. `transcript`: its path, or why there is none.
 * @param {string} root @param {'tts' | 'asr'} verb @param {string} src @param {Record<string, unknown>} r
 */
async function speechReceipt(root, verb, src, r) {
  const read = await readTranscript(root, src);
  const transcript = read ? transcriptPath(src) : 'none: the service does not time words; `openfilm media get asr --src` makes one';
  if (verb === 'tts') return { src, dur: r.dur, voiceId: r.voiceId ?? r.voice, skip: r.skip, note: r.note, transcript };
  const text = read ? read.lines.map((l) => l.text).join(' ') : typeof r.text === 'string' ? r.text : '';
  return { src, dur: r.dur, text: text.slice(0, 400), ...(text.length > 400 ? { textOmitted: text.length - 400 } : {}), skip: r.skip, note: r.note, transcript };
}

/** A receipt as text, without what it cost. @param {unknown} receipt */
function show(receipt) {
  /** @type {(v: unknown) => unknown} */
  const visible = (v) => Array.isArray(v) ? v.map(visible)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !BILLING.has(k)).map(([k, x]) => [k, visible(x)])) : v;
  return JSON.stringify(visible(receipt), null, 2);
}

/* ── what there is, and subtitle translation ─────────────────────────────── */

/**
 * Whether `provider` says it takes the option `name` of `verb` (its `takes`).
 * @param {{ takes?: Partial<Record<string, string[]>> } | null | undefined} provider @param {string} verb @param {string} name
 */
const takes = (provider, verb, name) => Boolean(provider?.takes?.[verb]?.includes(name));

/**
 * A verb's options as the agent is shown them: an opt-in option (`optIn`) only while the provider that would serve it
 * takes it, else left out, so that for every other provider the options are exactly what they were.
 * @param {Record<string, Option>} options @param {{ takes?: Partial<Record<string, string[]>> } | null} provider @param {string} verb
 */
function shownOptions(options, provider, verb) {
  return Object.fromEntries(Object.entries(options).flatMap(([name, { optIn, ...option }]) => (optIn && !takes(provider, verb, name) ? [] : [[name, option]])));
}

/**
 * What the agent can get here now: the verbs something connected makes, with their options, and `note`, what is not
 * connected (null: everything is). With nothing connected, no verbs and a note saying what to do instead. `only`: that
 * one verb, connected or not. `web`: with web search and reading web pages (WEB_VERBS), for an agent without its own.
 * @param {string} [only] @param {{ web?: boolean }} [options]
 * `services`: the services there are and where the person connects them (services()).
 * @returns {Promise<{ verbs: { verb: string, help: string, dir?: string, options: Record<string, Option> }[], note: string | null, services: string }>}
 */
export async function catalog(only, { web = false } = {}) {
  if (only !== undefined && !VERBS[only]) throw new HttpError(400, `there is no ${only}; there is ${Object.keys(VERBS).join(', ')}`);
  /* what each service offers now, to name the ones that would make what is not connected */
  await freshProviders();
  const settings = await providerSettings();
  /* the person's own services: `call`, listed with each of them, whenever there is one */
  const own = settings.custom;
  const listed = Object.entries(VERBS).filter(([verb]) => (only === undefined
    ? (verb === 'call' ? own.length > 0 : (web || !WEB_VERBS.includes(verb)) && offered(verb))
    : verb === only));
  const all = await Promise.all(listed.map(async ([verb, spec]) => {
    const provider = verb === 'call' ? null : await chooseProvider(/** @type {Verb} */ (verb), { settings });
    return {
      verb, help: verb === 'call' && own.length ? `${spec.help} The person's services: ${servicesHelp(own).join('; ')}` : spec.help,
      ...(spec.dir ? { dir: spec.dir } : {}), options: shownOptions(spec.options, provider, verb),
      usable: verb === 'call' ? own.length > 0 : Boolean(provider),
    };
  }));
  const lacking = all.filter((v) => !v.usable && v.verb !== 'call').map((v) => v.verb);
  const missing = lacking.filter((verb) => !choiceGone(verb, settings));
  const gone = [...new Set(lacking.flatMap((verb) => choiceGone(verb, settings) ?? []))];
  if (only === undefined && !all.some((v) => v.usable)) return { verbs: [], note: [...gone, nothing()].join(' '), services: services() };
  const notes = [...gone, ...(missing.length ? [notConnected(missing)] : []), ...(only === 'call' && !own.length ? [NO_OWN_SERVICES] : [])];
  return {
    verbs: all.filter((v) => only !== undefined || v.usable).map(({ usable: _, ...v }) => v),
    note: notes.length ? notes.join(' ') : null,
    services: services(),
  };
}

/**
 * One question answered by the person's agent's own model, with no chat (an app with a chat, studio-process.mjs):
 * its words, whole. `light`: quick work (translating), at the model's lightest thinking unless `model` names an effort.
 * Throws `code: 'no-agent'` when no agent is ready.
 * @typedef {{ agent: string, options: Record<string, string | number | boolean> }} WritingModel
 * @typedef {{ mimeType: string, data: string }} WritingImage
 * @typedef {(text: string, signal?: AbortSignal, model?: WritingModel, images?: WritingImage[], onText?: (piece: string) => void, how?: { light?: boolean }) => Promise<string>} AskAgent
 */

/** The JSON in an agent's answer: all of it, or from its first `{` to its last `}` when the agent wrapped it in words. */
const jsonIn = (/** @type {string} */ answer) => {
  const from = answer.indexOf('{'), to = answer.lastIndexOf('}');
  return from >= 0 && to > from ? answer.slice(from, to + 1) : answer;
};

/**
 * Subtitle translation for captions.mjs: by the person's agent's own model when Studio is in an app with a chat
 * (`askAgent`), else through the provider chosen for `translate`; null when neither can. With no agent ready, the
 * provider does it when there is one, else it is `code: 'not-connected'`.
 * @param {string} root @param {{ askAgent?: AskAgent | null }} [options] @returns {Promise<TranslateLines | null>}
 */
export async function subtitleTranslator(root, { askAgent = null } = {}) {
  await servicesReady();
  /* translating turned off in Settings › Services (None): nothing translates */
  if ((await providerSettings()).translateOff) return null;
  const byProvider = await providerTranslator(root);
  if (!askAgent) return byProvider;
  /* the agent, model and thinking chosen in Settings › Services › Translate; none: the agent the chat is on, thinking
     at its lightest (translating needs no thinking, and it is most of the wait) */
  const chosen = (await providerSettings()).translateWith ?? undefined;
  /** @param {string[]} lines @param {string} language @param {'subtitles' | 'text'} kind @param {AbortSignal | undefined} signal */
  const translate = async (lines, language, kind, signal) => {
    const ask = translationAsk(lines, language, kind);
    const answer = await askAgent(`${ask.system}\n\n${ask.user}`, signal, chosen, undefined, undefined, { light: true });
    return translatedLines(jsonIn(answer), ask.count);
  };
  return async (job) => {
    const kind = /** @type {{ kind?: 'subtitles' | 'text' }} */ (job).kind ?? 'subtitles';
    const lines = job.lines;
    let out;
    try {
      out = await translate(lines, job.language, kind, job.signal);
    } catch (e) {
      if (/** @type {{ code?: unknown }} */ (e)?.code !== 'no-agent') throw e;
      if (byProvider) return byProvider(job);
      throw Object.assign(new Error('No agent is connected to translate the subtitles.'), { code: 'not-connected' });
    }
    /* a post's words in several languages: a line given back as it was is asked again with its like, apart (a model
       not thinking first kept an English sentence among Chinese ones as it was, 2026-12-02; alone it translated it) */
    const same = kind === 'text' && lines.length > 1 ? out.flatMap((line, i) => (line === String(lines[i]).trim() && wordy(String(lines[i])) ? [i] : [])) : [];
    if (same.length && same.length < lines.length) {
      const again = await translate(same.map((i) => lines[i]), job.language, kind, job.signal).catch(() => null);
      if (again) same.forEach((i, k) => { out[i] = again[k] ?? out[i]; });
    }
    return out;
  };
}

/** Words enough that coming back the same is not a name or a word kept as it is: three words, or six letters of CJK. */
const wordy = (/** @type {string} */ line) => {
  const plain = line.replace(/`[^`]*`|\]\([^)]*\)|https?:\/\/\S+/g, ' ');
  return (plain.match(/\p{L}{2,}/gu) ?? []).length >= 3 || (plain.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? []).length >= 6;
};

/** Subtitle translation through the provider chosen for `translate`; null when none can. @param {string} root */
async function providerTranslator(root) {
  const settings = await providerSettings();
  const provider = await chooseProvider('translate', { settings });
  if (!provider) return null;
  const door = doorFor(provider, providerKey(provider, settings)?.key);
  return async ({ signal = new AbortController().signal, ...job }) => {
    const result = await provider.run('translate', job, {
      door, model: chosenModel(settings, provider, 'translate'), root, signal, say: () => {}, read: (path) => readInput(root, path, false, signal),
    }).catch((e) => {
      /* the person asked for it in Studio: said to them, with where to top it up */
      if (e?.code === 'balance' && e.limit) throw new Error(`The ${provider.name} key reached the spending limit set on it. Raise or remove that limit at ${provider.keysUrl}, or use another key, then try again.`);
      if (e?.code === 'balance') throw new Error(`${provider.name} doesn't have enough balance for this. Top it up at ${provider.billingUrl}, or switch to another service, then try again.`);
      throw e;
    });
    const lines = result.receipt?.lines;
    if (!Array.isArray(lines)) throw new Error(`${provider.name} answered without the translated lines.`);
    return /** @type {string[]} */ (lines);
  };
}

/**
 * Transcription for Studio's "make subtitles" (captions.mjs): `get asr` for one source, through the provider chosen for
 * it. The person asked for it in Studio, so it asks nothing more. Throws `code: 'not-connected'` when nothing can.
 * @returns {Promise<Transcribe>}
 */
export async function subtitleTranscriber() {
  await servicesReady();
  return async (root, src, signal) => {
    if (!(await chooseProvider('asr', { settings: await providerSettings() }).catch(() => null))) {
      throw Object.assign(new Error(notConnected(['asr'])), { code: 'not-connected' });
    }
    await runGet(root, 'asr', { src }, { yes: true, signal });
  };
}

/* ── asking the person ───────────────────────────────────────────────────── */

/**
 * Questions for the person in the Studio pages showing a project: an `{ type: 'ask', ask }` event on its stream, until
 * one page answers (or 15 minutes pass, or the run is called off); then `{ type: 'asked', id }` so every page drops it.
 * A Notice is told the same way, as `{ type: 'notice', notice }`, and wants no answer.
 * `roots`: the projects pages are watching now.
 * @typedef {{ type: 'ask', ask: Spend & { id: string, sessionId?: string } } | { type: 'asked', id: string } | { type: 'notice', notice: Notice & { id: string } }} AskEvent
 * @param {{ emit: (root: string, event: AskEvent) => void, roots: () => string[] }} pages
 */
export function createAsks(pages) {
  /** @type {Map<string, { root: string, event: { type: 'ask', ask: Spend & { id: string, sessionId?: string } }, settle: (answer: SpendAnswer) => void }>} */
  const waiting = new Map();
  const real = (/** @type {string} */ path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  return {
    /** @param {string} root @param {Spend} spend @param {AbortSignal} [signal] @returns {Promise<SpendAnswer | null>} */
    ask(root, spend, signal) {
      if (signal?.aborted) return Promise.resolve('timeout');
      const shown = pages.roots().find((r) => real(r) === real(root));
      if (!shown) return Promise.resolve(null);
      const id = randomUUID();
      const sessionId = writingSession();
      const event = /** @type {const} */ ({ type: 'ask', ask: { id, ...spend, ...(sessionId ? { sessionId } : {}) } });
      return new Promise((done) => {
        const settle = (/** @type {SpendAnswer} */ answer) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          waiting.delete(id);
          pages.emit(shown, { type: 'asked', id });
          done(answer);
        };
        const cancel = () => settle('timeout');
        const timer = setTimeout(cancel, ASK_WAIT_MS);
        timer.unref();
        signal?.addEventListener('abort', cancel, { once: true });
        waiting.set(id, { root: shown, event, settle });
        pages.emit(shown, event);
      });
    },
    /** The person's answer from a page. @param {string} id @param {boolean} allow @param {string} [feedback] */
    answer(id, allow, feedback) {
      const one = waiting.get(id);
      one?.settle(feedback ? { feedback } : allow ? 'allow' : 'deny');
      return Boolean(one);
    },
    /** Tell the pages showing the project (none showing it: nobody is told). @param {string} root @param {Notice} notice */
    tell(root, notice) {
      const shown = pages.roots().find((r) => real(r) === real(root));
      if (shown) pages.emit(shown, { type: 'notice', notice: { id: randomUUID(), ...notice } });
    },
    /** The questions waiting in a project, for a page that opens meanwhile. @param {string} root */
    pending(root) {
      return [...waiting.values()].filter((w) => w.root === root).map((w) => w.event);
    },
  };
}

/**
 * What a run would cost before it runs (a page's Make button): with the person's OpenFilm credits, the service's quote
 * (the most it holds; `settles`: settled to what it made afterwards); with their own key, who bills them; on this
 * computer or with a service that needs no key, nothing. `pays: null`: nothing can run it now.
 * @param {string} verb @param {Record<string, unknown>} args @param {{ via?: string, model?: string }} [options]
 * @returns {Promise<{ pays: 'credits', credits?: number, settles?: boolean } | { pays: 'key', by: string } | { pays: 'free' } | { pays: null }>}
 */
export async function quoteGet(verb, args, { via, model } = {}) {
  await servicesReady();
  const settings = await providerSettings();
  if (model !== undefined && via === undefined) {
    const byKey = runOfKey(verb, model, settings);
    if (byKey?.via) { via = byKey.via; model = byKey.model || undefined; }
  }
  const provider = await chooseProvider(/** @type {Verb} */ (verb), { via: via ?? null, settings }).catch(() => null);
  if (!provider) return { pays: null };
  const key = providerKey(provider, settings);
  if (provider.quote) {
    const signal = AbortSignal.timeout(8000);
    const quote = await provider.quote(/** @type {Verb} */ (verb), args, { door: doorFor(provider, key?.key), model: model ?? chosenModel(settings, provider, verb), root: '', signal, say: () => {}, read: async () => new Uint8Array() }).catch(() => null);
    return quote ? { pays: 'credits', credits: quote.credits, settles: quote.settles } : { pays: 'credits' };
  }
  return provider.ready || (provider.keyless && !key?.key) ? { pays: 'free' } : { pays: 'key', by: provider.name };
}

/* ── the route ───────────────────────────────────────────────────────────── */

/**
 * Studio's `/api/get` (the CLI, with the launch key; a page answers asks with its cookie):
 *   GET  /api/get[?verb=][&web=1] → { verbs: [{ verb, help, dir?, options }], note, services }: what can be got here now
 *                           (see catalog; `web=1` for an agent without web tools of its own)
 *   POST /api/get           { folder, verb, args, via?, model?, yes? } → { ok: true, text } once it is done, or
 *                           { ok: false, code, text, reason? }: code 2, not a project or a wrong command; 1, it did not run
 *                           (`reason` 'balance': the service's account had too little left)
 *   POST /api/get/asks/:id  { allow, feedback? } → { answered }: the person's answer to a question about spending
 *   POST /api/get/quote     { verb, args, via?, model? } → what that run would cost now (quoteGet)
 *   POST /api/get/library   { verb, args } → { code, lines }: a search of OpenFilm's own library (src/library-search.mjs),
 *                           answered with the library and its model kept loaded here, so it takes milliseconds
 * @param {Req} req @param {Res} res @param {string[]} parts the path after /api/get @param {ReturnType<typeof createAsks>} asks
 * @param {'person' | 'agent'} caller authenticated by Studio
 * @param {(root: string) => void} [made] told once how the files a run landed were made is on record (media-made.mjs)
 * @param {string} [project] the only folder a sandboxed session can work in
 */
export async function getRoute(req, res, parts, asks, caller, made, project) {
  await servicesReady();
  if (!parts.length && req.method === 'GET') {
    const query = new URL(req.url ?? '', 'http://studio').searchParams;
    return json(res, 200, await catalog(query.get('verb') ?? undefined, { web: query.get('web') === '1' }));
  }
  if (parts[0] === 'asks' && parts[1] && req.method === 'POST') {
    const { allow, feedback } = /** @type {{ allow?: unknown, feedback?: unknown }} */ (await readJson(req));
    if (feedback !== undefined && (typeof feedback !== 'string' || !feedback.trim() || feedback.length > 1000)) {
      throw new HttpError(400, 'Feedback must be between 1 and 1,000 characters.');
    }
    return json(res, 200, { answered: asks.answer(parts[1], allow === true, feedback?.trim()) });
  }
  if (parts[0] === 'quote' && parts.length === 1 && req.method === 'POST') {
    const body = /** @type {{ verb?: unknown, args?: unknown, via?: unknown, model?: unknown }} */ (await readJson(req));
    const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? /** @type {Record<string, unknown>} */ (body.args) : {};
    return json(res, 200, await quoteGet(String(body.verb ?? ''), args, {
      ...(typeof body.via === 'string' && body.via ? { via: body.via } : {}),
      ...(typeof body.model === 'string' && body.model ? { model: body.model } : {}),
    }));
  }
  if (parts[0] === 'library' && parts.length === 1 && req.method === 'POST') {
    const { verb, args } = /** @type {{ verb?: unknown, args?: unknown }} */ (await readJson(req));
    const { LIBRARY_VERBS, libraryGet } = await import('../../src/library-search.mjs');
    const given = args && typeof args === 'object' && !Array.isArray(args) ? /** @type {Record<string, string | true>} */ (args) : {};
    if (typeof verb !== 'string' || !(verb in LIBRARY_VERBS) || 'take' in given) throw new HttpError(400, 'a search of the library, please');
    return json(res, 200, await libraryGet(verb, given));
  }
  /* the project's paid runs left pending ({ folder }): listed, or collected again (never made and paid again) */
  if ((parts[0] === 'pending' || parts[0] === 'recover') && parts.length === 1 && req.method === 'POST') {
    const folder = /** @type {{ folder?: unknown }} */ (await readJson(req) ?? {}).folder;
    const root = resolve(String(folder ?? ''));
    if (project && realpathSync(root) !== project) throw new HttpError(403, 'This command belongs to a different project.');
    if (!isProjectFolder(root)) throw new HttpError(400, 'folder: a project');
    return json(res, 200, parts[0] === 'pending' ? { runs: await pendingRuns(root) } : await recoverRuns(root, made ? { made } : {}));
  }
  if (parts.length || req.method !== 'POST') throw new HttpError(404, 'no such API');
  const body = /** @type {{ folder?: unknown, verb?: unknown, args?: unknown, via?: unknown, model?: unknown, yes?: unknown }} */ (await readJson(req));
  /* the CLI gone (Ctrl-C): the run stops with it */
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const root = resolve(String(body.folder ?? ''));
    if (project && realpathSync(root) !== project) throw new HttpError(403, 'This command belongs to a different project.');
    /* a project, film or none (src/project-folder.mjs): media is made for one with no film yet too */
    if (!isProjectFolder(root)) throw usage(`${root} is not a project; \`openfilm open\` makes one`);
    const given = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? /** @type {Record<string, unknown>} */ (body.args) : {};
    const text = await runGet(root, String(body.verb ?? ''), given, {
      ...(typeof body.via === 'string' && body.via ? { via: body.via } : {}),
      ...(typeof body.model === 'string' && body.model ? { model: body.model } : {}),
      yes: caller === 'person' && body.yes === true,
      ask: async (spend) => {
        const answer = await asks.ask(root, spend, controller.signal);
        if (caller === 'agent' && answer === null) throw new GetError('Open the project in Studio to confirm this paid video. Nothing was submitted or charged.');
        return answer;
      },
      tell: (notice) => asks.tell(root, notice),
      ...(made ? { made } : {}),
      signal: controller.signal,
    });
    json(res, 200, { ok: true, text });
  } catch (e) {
    if (controller.signal.aborted) return;
    json(res, 200, { ok: false, code: e instanceof GetError ? e.code : 1, text: errorText(e), ...(e instanceof GetError && e.reason ? { reason: e.reason } : {}) });
  }
}

// @ts-check
/**
 * ComfyUI as a service: pictures, clips and audio made by the person's own ComfyUI (on this computer, or one on their
 * network), with their own models, free. ComfyUI runs what a workflow says; the person brings the workflows they made
 * there, each exported in ComfyUI's API format (Workflow → Export (API)), and each is a model OpenFilm offers for what
 * it makes: on the canvas, in Settings → Services and to `openfilm media get --via comfyui`.
 *
 * Kept for every OpenFilm here, in `<shared home>/comfyui/`:
 *   settings.json          { url }: where ComfyUI is; none, found where it usually is (127.0.0.1:8188, ComfyUI
 *                          Desktop's 127.0.0.1:8000)
 *   workflows/<name>.json  a workflow as ComfyUI exported it; its file's name is its name and its id. One put there by
 *                          hand (or by an agent) is one too.
 *
 * What a workflow takes is read from it (`readWorkflow`): the prompt goes into the text its sampler's positive
 * conditioning comes from (or wherever the workflow writes {prompt}); pictures into its Load Image nodes, in order, the
 * one that feeds an end frame last; every seed is new each run; and when a shape is asked (or a first frame has one),
 * every node of the workflow's size gets a size of that shape with as many pixels. How long a clip is, and its frame
 * rate, are the workflow's.
 *
 * A run uploads the pictures, queues the workflow, asks after it until ComfyUI says it ended, and fetches what it
 * saved: an MP4 for a clip, a picture or audio as saved. Stopped, it is taken off ComfyUI's
 * queue, or interrupted while it runs.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { sharedHome } from '../../../src/locations.mjs';
import { ffmpeg } from '../../../src/media-tools.mjs';
import { HttpError, json, readJson } from '../http.mjs';
import { imageSize, landing, list, madePicture, mimeOf, mp4Facts, notes, number, round, sleep, text } from './common.mjs';

/**
 * @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb
 * @typedef {import('./contract.mjs').RunContext} RunContext @typedef {import('./contract.mjs').ModelSpec} ModelSpec
 * @typedef {import('../http.mjs').Req} Req @typedef {import('../http.mjs').Res} Res
 * @typedef {{ class_type: string, inputs: Record<string, unknown>, _meta?: { title?: string } }} Node
 * @typedef {Record<string, Node>} Graph
 */

/**
 * What a workflow takes and makes, read from it. `prompt`: where the prompt goes (`mark`: in place of {prompt} in
 * that text). `pictures`: its Load Image nodes, in the order pictures fill them; `last`: the last of them feeds an end
 * frame. `size`: the workflow's own size, and `sized`, the nodes that have it (none: its size is not one of its
 * inputs); `step`, what a size is a multiple of. `seconds`: a clip's length (null: not said). `seeds`: its seeds.
 * @typedef {{
 *   kind: 'image' | 'video' | 'tts' | 'music' | 'sfx',
 *   prompt: { id: string, input: string, mark?: true }[],
 *   pictures: string[],
 *   last: boolean,
 *   size: { width: number, height: number } | null,
 *   sized: string[],
 *   step: number,
 *   seconds: number | null,
 *   seeds: { id: string, input: string }[],
 * }} Reading
 */

/** A workflow kept: its name (its file's), what it makes and takes, or why it cannot be run. */
/** @typedef {{ id: string, name: string, graph: Graph, reading: Reading, problem?: undefined } | { id: string, name: string, problem: string, code?: Refusal, graph?: undefined, reading?: undefined }} Workflow */

/**
 * The two ways a file is most often not a workflow OpenFilm runs, named so Studio says them in the person's language:
 * `saved`, the workflow as ComfyUI saves it rather than as it exports it for its API; `not-workflow`, not one at all.
 * @typedef {'saved' | 'not-workflow'} Refusal
 */
const refused = (/** @type {string} */ message, /** @type {Refusal} */ code) => Object.assign(new Error(message), { code });

const NAME = 'ComfyUI';
/** Where ComfyUI usually is: its own server, then ComfyUI Desktop's. */
export const USUAL = ['http://127.0.0.1:8188', 'http://127.0.0.1:8000'];
/** How often a queued workflow is asked after (tests make it short). */
export const polling = { ms: 1500 };

export const comfyHome = () => join(sharedHome(), 'comfyui');
const workflowsDir = () => join(comfyHome(), 'workflows');
const settingsFile = () => join(comfyHome(), 'settings.json');

/* ── reading a workflow ──────────────────────────────────────────────────── */

/** One node's output, as an input names it: `[node id, output]`. */
const isLink = (/** @type {unknown} */ v) => Array.isArray(v) && v.length === 2 && (typeof v[0] === 'string' || typeof v[0] === 'number') && typeof v[1] === 'number';
const isNumber = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v);
const titleOf = (/** @type {Node} */ node) => `${node._meta?.title ?? ''} ${node.class_type}`;

/** Nodes producing files for the project. */
const SAVES_VIDEO = /SaveVideo|SaveWEBM|SaveAnimated(WEBP|PNG)|VideoCombine/i;
const SAVES_IMAGE = /SaveImage|Image ?Save/i;
const SAVES_AUDIO = /^SaveAudio(?:Advanced|MP3|Opus|WAV|FLAC)?$/i;
const SPEECH = /tts|text[ _-]*to[ _-]*speech|voice[ _-]*clon|speech[ _-]*synth/i;
const EFFECT = /sfx|sound[ _-]*effect|foley/i;
/** The inputs a prompt's text is written in, by the nodes that encode or hold it. */
const TEXT_INPUTS = ['text', 'prompt', 'text_g', 'text_l', 'positive_prompt', 'string', 'value'];
/** The inputs conditioning comes through, followed back from a sampler's positive to its text. */
const CONDITIONING = /^(positive|conditioning|conditioning_1|conditioning_to|cond|text_embeds)$/;
/** The inputs a node's frame count and frame rate are in. */
const FRAMES = ['length', 'num_frames', 'video_frames', 'frames_number', 'video_length'];
const RATES = ['fps', 'frame_rate'];

/**
 * A workflow as ComfyUI's API takes it, from what was given: the API format itself (or a request that carries it,
 * `{ prompt }`). Throws a sentence when it is not one, saying how to get one.
 * @param {unknown} raw @returns {Graph}
 */
export function graphOf(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { throw refused('This is not a workflow: it is not JSON.', 'not-workflow'); }
  }
  const o = /** @type {Record<string, unknown>} */ (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  if (Array.isArray(o.nodes) && Array.isArray(o.links)) {
    throw refused('This is a workflow as ComfyUI saves it, not in its API format: in ComfyUI, open it and choose Workflow → Export (API), then add that file.', 'saved');
  }
  const graph = o.prompt && typeof o.prompt === 'object' && !Array.isArray(o.prompt) ? /** @type {Record<string, unknown>} */ (o.prompt) : o;
  const nodes = Object.entries(graph);
  const node = (/** @type {unknown} */ n) => Boolean(n && typeof n === 'object' && typeof /** @type {Node} */ (n).class_type === 'string'
    && /** @type {Node} */ (n).inputs && typeof /** @type {Node} */ (n).inputs === 'object');
  if (!nodes.length || !nodes.every(([, n]) => node(n))) throw refused('This is not a ComfyUI workflow in its API format: in ComfyUI, choose Workflow → Export (API).', 'not-workflow');
  return /** @type {Graph} */ (graph);
}

/** Only inspect the audio output's dependencies. Unrelated text, picture previews and loaders stay untouched.
 * @param {Graph} graph @param {string[]} ids */
function audioSources(graph, ids) {
  const sources = new Set(ids.filter((id) => SAVES_AUDIO.test(graph[id].class_type)));
  for (const id of sources) {
    for (const value of Object.values(graph[id].inputs)) {
      if (!isLink(value)) continue;
      const parent = String(/** @type {unknown[]} */ (value)[0]);
      if (Object.hasOwn(graph, parent)) sources.add(parent);
    }
  }
  return [...sources];
}

/**
 * What a workflow makes and takes (see `Reading`). Throws a sentence when it saves nothing.
 * @param {Graph} graph @returns {Reading}
 */
export function readWorkflow(graph) {
  const ids = Object.keys(graph).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  const audio = audioSources(graph, ids);
  const kind = ids.some((id) => SAVES_VIDEO.test(graph[id].class_type)) ? 'video'
    : ids.some((id) => SAVES_IMAGE.test(graph[id].class_type)) ? 'image'
    : audio.length ? audio.some((id) => SPEECH.test(titleOf(graph[id]))) ? 'tts'
      : audio.some((id) => EFFECT.test(titleOf(graph[id]))) ? 'sfx' : 'music'
    : ids.some((id) => /PreviewImage/i.test(graph[id].class_type)) ? 'image' : null;
  if (!kind) throw new Error('This workflow saves nothing. End it in a Save Image, Save Video or Save Audio node in ComfyUI, then export it again.');
  if (kind !== 'image' && kind !== 'video') {
    return { kind, prompt: promptOf(graph, audio, kind), pictures: [], last: false, size: null, sized: [], step: 1,
      seconds: null, seeds: seedsOf(graph, audio) };
  }
  return {
    kind,
    prompt: promptOf(graph, ids),
    ...picturesOf(graph, ids),
    ...sizeOf(graph, ids),
    seconds: kind === 'video' ? secondsOf(graph, ids) : null,
    seeds: seedsOf(graph, ids),
  };
}

/** The string inputs of a node a prompt is written in. @param {Node} node */
const textInputs = (node) => TEXT_INPUTS.filter((name) => typeof node.inputs[name] === 'string');

/**
 * Where the prompt goes: wherever the workflow writes {prompt}; else the text its samplers' positive conditioning comes
 * from (followed back through what conditions it, to the node whose text it is, or the node that text comes from);
 * else a positive prompt by name; else the first text encoder not named negative. None: it takes no prompt.
 * @param {Graph} graph @param {string[]} ids @param {'tts' | 'music' | 'sfx'} [audio]
 */
function promptOf(graph, ids, audio) {
  /** @type {Reading['prompt']} */
  const marked = [];
  for (const id of ids) {
    for (const [input, v] of Object.entries(graph[id].inputs)) if (typeof v === 'string' && v.includes('{prompt}')) marked.push({ id, input, mark: true });
  }
  if (marked.length) return marked;
  /** @type {Map<string, string[]>} */
  const found = new Map();
  const seen = new Set();
  const visit = (/** @type {string} */ id, /** @type {number} */ depth) => {
    const node = graph[id];
    if (!node || seen.has(id) || depth > 16) return;
    seen.add(id);
    const own = textInputs(node);
    if (own.length) { found.set(id, own); return; }
    for (const name of TEXT_INPUTS) { const v = node.inputs[name]; if (isLink(v)) visit(String(/** @type {unknown[]} */ (v)[0]), depth + 1); }
    for (const [name, v] of Object.entries(node.inputs)) if (CONDITIONING.test(name) && isLink(v)) visit(String(/** @type {unknown[]} */ (v)[0]), depth + 1);
  };
  // Speech text and reference transcripts are distinct. Leave the voice, its sample and its transcript as exported.
  if (audio) {
    for (const id of ids) {
      const node = graph[id];
      if (audio === 'tts' ? !SPEECH.test(titleOf(node)) : !/audio|music|sfx|foley|ace.?step/i.test(titleOf(node))) continue;
      const names = audio === 'tts' ? ['target_text', 'text_to_speak', 'tts_text', 'input_text', 'text', 'prompt'] : ['tags', 'prompt', 'text'];
      for (const input of names) {
        const value = node.inputs[input];
        if (typeof value === 'string') return [{ id, input }];
        if (isLink(value)) visit(String(/** @type {unknown[]} */ (value)[0]), 0);
        if (found.size) return [...found].flatMap(([id, inputs]) => inputs.map((input) => ({ id, input })));
      }
    }
  }
  for (const id of ids) {
    const node = graph[id];
    for (const [name, v] of Object.entries(node.inputs)) {
      if (isLink(v) && (name === 'positive' || (name === 'conditioning' && /Guider/i.test(node.class_type)))) visit(String(/** @type {unknown[]} */ (v)[0]), 0);
    }
  }
  if (!found.size) {
    for (const id of ids) {
      for (const name of ['positive_prompt', 'text_positive']) if (typeof graph[id].inputs[name] === 'string') found.set(id, [name]);
    }
  }
  if (!found.size) {
    const encoder = ids.find((id) => /TextEncode|Prompt/i.test(graph[id].class_type) && !/neg/i.test(titleOf(graph[id])) && textInputs(graph[id]).length);
    if (encoder) found.set(encoder, textInputs(graph[encoder]));
  }
  return [...found].flatMap(([id, inputs]) => inputs.map((input) => ({ id, input })));
}

/**
 * Its Load Image nodes in the order pictures fill them: by their ids, the one that feeds an end (or last) frame, or is
 * named so, last.
 * @param {Graph} graph @param {string[]} ids
 */
function picturesOf(graph, ids) {
  const loads = ids.filter((id) => /LoadImage/i.test(graph[id].class_type) && !/Mask/i.test(graph[id].class_type) && typeof graph[id].inputs.image === 'string');
  /** the Load Image nodes found back from an input, through what changes a picture on its way */
  const back = (/** @type {unknown} */ link, /** @type {Set<string>} */ into, depth = 0) => {
    if (!isLink(link) || depth > 6) return;
    const id = String(/** @type {unknown[]} */ (link)[0]);
    if (loads.includes(id)) { into.add(id); return; }
    for (const [name, v] of Object.entries(graph[id]?.inputs ?? {})) if (/image|pixels|frame/i.test(name)) back(v, into, depth + 1);
  };
  const ends = /** @type {Set<string>} */ (new Set());
  for (const id of ids) {
    for (const [name, v] of Object.entries(graph[id].inputs)) if (/^(end|last)_?(image|frame)/i.test(name)) back(v, ends);
  }
  const isEnd = (/** @type {string} */ id) => ends.has(id) || /\b(end|last)\b/i.test(graph[id]._meta?.title ?? '');
  const pictures = [...loads.filter((id) => !isEnd(id)), ...loads.filter(isEnd)];
  return { pictures, last: pictures.length > 1 && isEnd(pictures.at(-1) ?? '') };
}

/**
 * The workflow's size: that of its latent (or the node that makes a clip from a picture), else of the first node with
 * a width and a height; and every node of that size, changed together.
 * @param {Graph} graph @param {string[]} ids
 */
function sizeOf(graph, ids) {
  const sized = ids.filter((id) => isNumber(graph[id].inputs.width) && isNumber(graph[id].inputs.height));
  const main = sized.find((id) => /Latent|ToVideo|Video/i.test(graph[id].class_type)) ?? sized[0];
  if (!main) return { size: null, sized: [], step: 16 };
  const size = { width: /** @type {number} */ (graph[main].inputs.width), height: /** @type {number} */ (graph[main].inputs.height) };
  return {
    size,
    sized: sized.filter((id) => graph[id].inputs.width === size.width && graph[id].inputs.height === size.height),
    /* LTX-Video's sizes are multiples of 32 */
    step: /LTXV/i.test(graph[main].class_type) ? 32 : 16,
  };
}

/** How long a clip it makes is: its frames over its frame rate (Wan's 16 when none is said, else 24). @param {Graph} graph @param {string[]} ids */
function secondsOf(graph, ids) {
  const first = (/** @type {string[]} */ names) => {
    for (const id of ids) for (const name of names) if (isNumber(graph[id].inputs[name])) return /** @type {number} */ (graph[id].inputs[name]);
    return null;
  };
  const frames = first(FRAMES);
  if (!frames) return null;
  const rate = first(RATES) ?? (ids.some((id) => /Wan/i.test(graph[id].class_type)) ? 16 : 24);
  return Math.round((frames / rate) * 10) / 10;
}

/** Its seeds: each node's own, or the number a seed comes from. @param {Graph} graph @param {string[]} ids */
function seedsOf(graph, ids) {
  /** @type {Reading['seeds']} */
  const seeds = [];
  for (const id of ids) {
    for (const [name, v] of Object.entries(graph[id].inputs)) {
      if (!/^(noise_)?seed$/.test(name)) continue;
      if (isNumber(v)) seeds.push({ id, input: name });
      else if (isLink(v)) {
        const from = String(/** @type {unknown[]} */ (v)[0]);
        const input = ['seed', 'noise_seed', 'value', 'int'].find((n) => isNumber(graph[from]?.inputs[n]));
        if (input && !seeds.some((s) => s.id === from)) seeds.push({ id: from, input });
      }
    }
  }
  return seeds;
}

const IMAGE_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'];
const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];

/** What a workflow makes, as the canvas offers it (contract.mjs ModelSpec). @param {Reading} r @returns {ModelSpec} */
export function specOf(r) {
  if (r.kind !== 'image' && r.kind !== 'video') return { workflowAudio: true };
  const ratios = r.size ? { ratios: r.kind === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS } : {};
  if (r.kind === 'image') return { ...ratios, refs: r.pictures.length };
  return {
    ...ratios, refs: 0,
    frames: r.pictures.length === 0 ? false : r.pictures.length === 1 ? 'first-required' : true,
    ...(r.seconds ? { only: [Math.max(1, Math.round(r.seconds))] } : {}),
  };
}

/**
 * A size of the shape `ratio` (`16:9`, or a picture's `1080:1920`) with as many pixels as `own`, each side a multiple
 * of `step`; null when `ratio` is not a shape.
 * @param {string} ratio @param {{ width: number, height: number }} own @param {number} step
 */
export function sizeFor(ratio, own, step) {
  const [a, b] = ratio.split(':').map(Number);
  if (!a || !b || !Number.isFinite(a / b)) return null;
  const area = own.width * own.height;
  const side = (/** @type {number} */ v) => Math.max(step * 4, Math.round(v / step) * step);
  return { width: side(Math.sqrt((area * a) / b)), height: side(Math.sqrt((area * b) / a)) };
}

/* ── the workflows kept ──────────────────────────────────────────────────── */

/** each file read, by its path: as it was when last changed */
const read = /** @type {Map<string, { changed: number, workflow: Workflow }>} */ (new Map());

/** A name a workflow can be kept by: a file's name, without folders or what Windows refuses. */
export function cleanName(/** @type {unknown} */ value) {
  const name = text(value).replace(/\.json$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (!name) throw Object.assign(new Error('Give the workflow a name.'), { status: 400 });
  if (name.length > 60) throw Object.assign(new Error('A workflow\'s name is 60 characters at most.'), { status: 400 });
  return name;
}

/** Every workflow kept, by name; one that cannot be read says why. @returns {Workflow[]} */
export function workflows() {
  let files = /** @type {string[]} */ ([]);
  try { files = readdirSync(workflowsDir()).filter((f) => f.toLowerCase().endsWith('.json') && !f.startsWith('.')); } catch { /* none yet */ }
  const kept = files.map((file) => {
    const path = join(workflowsDir(), file);
    const id = file.slice(0, -'.json'.length);
    let changed = 0;
    try { changed = statSync(path).mtimeMs; } catch { /* gone meanwhile */ }
    const was = read.get(path);
    if (was && was.changed === changed) return was.workflow;
    /** @type {Workflow} */
    let workflow;
    try {
      const graph = graphOf(readFileSync(path, 'utf8'));
      workflow = { id, name: id, graph, reading: readWorkflow(graph) };
    } catch (e) {
      workflow = { id, name: id, problem: e instanceof Error ? e.message : String(e), code: codeOf(e) };
    }
    read.set(path, { changed, workflow });
    return workflow;
  });
  return kept.sort((a, b) => a.name.localeCompare(b.name));
}

/** The refusal an error names, if it is one of the two. @param {unknown} e @returns {Refusal | undefined} */
const codeOf = (e) => {
  const code = /** @type {{ code?: unknown }} */ (e)?.code;
  return code === 'saved' || code === 'not-workflow' ? code : undefined;
};

/** The workflows that run, by what they make. */
function byKind(/** @type {Workflow[]} */ all) {
  /** @type {Partial<Record<Verb, { id: string, name: string, spec: ModelSpec }[]>>} */
  const models = {};
  for (const w of all) if (w.reading) (models[w.reading.kind] ??= []).push({ id: w.id, name: w.name, spec: specOf(w.reading) });
  return models;
}

/** What it has now: read when first asked and again on `refresh`. @type {Workflow[] | null} */
let have = null;
const now = () => (have ??= workflows());

/** Where the person said ComfyUI is, or null. */
export function savedAddress() {
  try {
    const url = JSON.parse(readFileSync(settingsFile(), 'utf8'))?.url;
    return typeof url === 'string' && url ? url : null;
  } catch { return null; }
}

/** An address as kept: http(s), no key, query or fragment, no trailing slash. Throws a sentence. @param {unknown} value */
export function cleanAddress(value) {
  let raw = text(value);
  if (raw && !/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;
  let url;
  try { url = new URL(raw); } catch { throw Object.assign(new Error('Where ComfyUI is is an address, e.g. http://127.0.0.1:8188'), { status: 400 }); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Object.assign(new Error('Where ComfyUI is is an address, e.g. http://127.0.0.1:8188'), { status: 400 });
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * What ComfyUI says of itself at `base` (its version, and the graphics card it runs on), or null when nothing answers
 * there as ComfyUI.
 * @param {string} base @param {AbortSignal} [signal]
 * @returns {Promise<{ version: string, device: string, memory: number } | null>}
 */
export async function probe(base, signal) {
  try {
    const res = await fetch(`${base}/system_stats`, { signal: AbortSignal.any([AbortSignal.timeout(2500), ...(signal ? [signal] : [])]) });
    if (!res.ok) { await res.body?.cancel(); return null; }
    const stats = /** @type {any} */ (await res.json());
    if (!stats?.system || !Array.isArray(stats.devices)) return null;
    const device = stats.devices.find((/** @type {any} */ d) => d?.type !== 'cpu') ?? stats.devices[0];
    return {
      version: text(stats.system.comfyui_version),
      device: text(device?.name).replace(/^cuda:\d+\s*/, '').replace(/\s*:\s*cudaMallocAsync$/, ''),
      memory: number(device?.vram_total) ?? 0,
    };
  } catch { return null; }
}

/** Where ComfyUI is now: where the person said, else the first usual place it answers at, else null. */
async function found(/** @type {AbortSignal} */ signal) {
  const saved = savedAddress();
  if (saved) return saved;
  for (const url of USUAL) if (await probe(url, signal)) return url;
  return null;
}

/* ── a run ───────────────────────────────────────────────────────────────── */

const JSON_TYPE = { 'content-type': 'application/json' };

/**
 * A request to ComfyUI at `base`; one that cannot reach it says so plainly.
 * @param {string} base @param {string} path @param {RequestInit} init @param {RunContext} ctx
 */
async function send(base, path, init, ctx) {
  try {
    return await fetch(`${base}${path}`, { signal: ctx.signal, ...init });
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    throw new Error(`ComfyUI is not answering at ${base}: open ComfyUI, or set where it is in Studio (Settings → Services → ComfyUI).`);
  }
}

/** A picture of the project uploaded to ComfyUI's input folder (named by its contents, so sent once): its name there. */
async function upload(/** @type {string} */ base, /** @type {string} */ path, /** @type {RunContext} */ ctx) {
  const bytes = await ctx.read(path);
  const name = `openfilm-${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}${extname(path).toLowerCase() || '.png'}`;
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(bytes)], { type: mimeOf(path) }), name);
  form.append('type', 'input');
  form.append('overwrite', 'true');
  const res = await send(base, '/upload/image', { method: 'POST', body: form }, ctx);
  if (!res.ok) throw new Error(`ComfyUI did not take the picture ${path} (it answered ${res.status}).`);
  const got = /** @type {any} */ (await res.json().catch(() => ({})));
  const sub = text(got?.subfolder);
  const named = text(got?.name) || name;
  return sub ? `${sub}/${named}` : named;
}

/** Why ComfyUI refused a workflow, from its answer: what it said, and the first nodes it named. @param {Response} res */
async function refusal(res) {
  const said = /** @type {any} */ (await res.json().catch(() => null));
  const lines = [text(said?.error?.message) || `it answered ${res.status}`];
  for (const [id, node] of Object.entries(said?.node_errors ?? {}).slice(0, 3)) {
    for (const e of /** @type {any[]} */ ((/** @type {any} */ (node))?.errors ?? []).slice(0, 2)) {
      const details = text(e?.details);
      lines.push(`${text(/** @type {any} */ (node)?.class_type) || 'a node'} (${id}): ${text(e?.message)}${details ? `: ${details.length > 240 ? `${details.slice(0, 239)}…` : details}` : ''}`);
    }
  }
  return `ComfyUI did not run the workflow: ${lines.join('. ')}`;
}

/** Why a run stopped, from its history's messages; a graphics card out of memory says what to change. @param {any} entry */
function failureOf(entry) {
  const messages = /** @type {any[]} */ (Array.isArray(entry?.status?.messages) ? entry.status.messages : []);
  const error = messages.find((m) => m?.[0] === 'execution_error')?.[1];
  if (messages.some((m) => m?.[0] === 'execution_interrupted') && !error) return 'It was stopped in ComfyUI.';
  if (!error) return 'ComfyUI could not run it.';
  const said = (text(error.exception_message).split('\n')[0] ?? '').trim();
  const memory = /out of memory|allocation on device|OutOfMemory/i.test(`${said} ${text(error.exception_type)}`);
  return `ComfyUI stopped at ${text(error.node_type) || 'a node'} (${text(error.node_id)}): ${said}${memory ? ' The graphics card ran out of memory: make the workflow\'s size or length smaller, or use a smaller model.' : ''}`;
}

/** The ids on ComfyUI's queue, running and waiting, or null when it cannot be read. @param {string} base @param {AbortSignal} [signal] */
async function queued(base, signal) {
  try {
    const q = /** @type {any} */ (await (await fetch(`${base}/queue`, { signal: AbortSignal.any([AbortSignal.timeout(5000), ...(signal ? [signal] : [])]) })).json());
    const ids = (/** @type {unknown} */ list) => (Array.isArray(list) ? list.map((item) => text(item?.[1])) : []);
    return { running: ids(q?.queue_running), waiting: ids(q?.queue_pending) };
  } catch { return null; }
}

/** A run stopped here: taken off ComfyUI's queue, or interrupted while it runs. Nothing is said when ComfyUI is gone. */
async function stop(/** @type {string} */ base, /** @type {string} */ id) {
  const q = await queued(base);
  const post = (/** @type {string} */ path, /** @type {unknown} */ body) => fetch(`${base}${path}`, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    .then((r) => r.body?.cancel(), () => {});
  if (q?.running.includes(id)) await post('/interrupt', { prompt_id: id });
  else await post('/queue', { delete: [id] });
}

/** ComfyUI's history of a run once it ended. @param {string} base @param {string} id @param {RunContext} ctx */
async function ended(base, id, ctx) {
  for (let asked = 1; ; asked += 1) {
    const res = await send(base, `/history/${encodeURIComponent(id)}`, {}, ctx);
    const entry = res.ok ? /** @type {any} */ (await res.json().catch(() => ({})))?.[id] : (await res.body?.cancel(), null);
    if (entry?.status?.status_str === 'error') throw new Error(failureOf(entry));
    if (entry && (entry.status?.completed || Object.keys(entry.outputs ?? {}).length)) return entry;
    /* now and then: one taken off the queue elsewhere (ComfyUI's own Cancel) is never coming */
    if (!entry && asked % 8 === 0) {
      const q = await queued(base, ctx.signal);
      if (q && !q.running.includes(id) && !q.waiting.includes(id)) {
        const again = /** @type {any} */ (await (await send(base, `/history/${encodeURIComponent(id)}`, {}, ctx)).json().catch(() => ({})))?.[id];
        if (again) continue;
        throw new Error('It was taken off ComfyUI\'s queue before it ran.');
      }
    }
    await sleep(polling.ms, ctx.signal);
  }
}

const VIDEO_FILES = ['.mp4', '.mov', '.webm', '.mkv', '.gif', '.webp'];
const AUDIO_FILES = ['.flac', '.wav', '.mp3', '.opus', '.ogg', '.m4a', '.aac'];
const IMAGE_FILES = ['.png', '.jpg', '.jpeg', '.webp'];

/**
 * The file a run saved that is what it made: of its saved outputs (else its previews), the first of the kind's
 * extensions in their order (a clip's MP4 before an animated picture).
 * @param {any} entry @param {Reading['kind']} kind
 */
export function madeFile(entry, kind) {
  /** @type {{ filename: string, subfolder: string, type: string }[]} */
  const files = [];
  for (const out of Object.values(entry?.outputs ?? {})) {
    for (const value of Object.values(out ?? {})) {
      if (!Array.isArray(value)) continue;
      for (const f of value) if (f && typeof f.filename === 'string') files.push({ filename: f.filename, subfolder: text(f.subfolder), type: text(f.type) || 'output' });
    }
  }
  const order = kind === 'video' ? VIDEO_FILES : kind === 'image' ? IMAGE_FILES : AUDIO_FILES;
  const rank = (/** @type {typeof files[number]} */ f) => (f.type === 'output' ? 0 : 100) + order.indexOf(extname(f.filename).toLowerCase());
  return files.filter((f) => order.includes(extname(f.filename).toLowerCase())).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** Whether an MP4 has a sound track (a `soun` handler). @param {Uint8Array} bytes */
export function hasSound(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = b.indexOf('hdlr'); at !== -1; at = b.indexOf('hdlr', at + 4)) if (b.toString('latin1', at + 12, at + 16) === 'soun') return true;
  return false;
}

/** Check the saved stream without transcoding it. A streaming FLAC can omit its total sample count.
 * @param {Uint8Array} bytes @param {string} ext @param {AbortSignal} signal */
async function audioDuration(bytes, ext, signal) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-comfyui-'));
  try {
    const file = join(dir, `audio${ext}`);
    await writeFile(file, bytes);
    const probe = async (/** @type {string} */ fields) => {
      const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
        '-format_whitelist', 'wav,mp3,flac,aac,mov,ogg', '-select_streams', 'a:0', '-show_entries', fields, '-of', 'csv=p=0', file],
      { timeout: 15_000, signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
      return stdout.trim().split(/\r?\n/);
    };
    const [kind, duration] = await probe('stream=codec_type:format=duration');
    if (kind === 'audio') {
      if (Number(duration) > 0) return round(Number(duration));
      const packets = await probe('packet=pts_time,duration_time');
      const [at, length] = packets[packets.length - 1].split(',').map(Number);
      if (at + length > 0) return round(at + length);
    }
  } catch {
    signal.throwIfAborted();
  } finally { await rm(dir, { recursive: true, force: true }); }
  throw new Error('ComfyUI returned audio that could not be read. Check the saved file and ffprobe.');
}

/** A clip in another video file (WebM, a GIF, an animated WebP…) as an MP4 the editor plays. */
async function asMp4(/** @type {Uint8Array} */ bytes, /** @type {string} */ ext, /** @type {AbortSignal} */ signal) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-comfyui-'));
  try {
    const from = join(dir, `made${ext}`), to = join(dir, 'made.mp4');
    await writeFile(from, bytes);
    try {
      await ffmpeg(['-i', from, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'veryfast',
        '-c:a', 'aac', '-movflags', '+faststart', to], { what: 'making an MP4 of the clip', signal }).done;
    } catch {
      throw new Error(`ComfyUI saved the clip as ${ext.slice(1).toUpperCase()}, which could not be made an MP4 here: save it with a Save Video node (MP4) in the workflow.`);
    }
    return new Uint8Array(await readFile(to));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Media made by the workflow the run names (`ctx.model`; its kind's first when none).
 * @param {Verb} verb @param {Record<string, unknown>} args @param {RunContext} ctx
 */
async function run(verb, args, ctx) {
  if (verb !== 'image' && verb !== 'video' && verb !== 'music' && verb !== 'tts' && verb !== 'sfx') throw new Error(`${NAME} makes pictures, clips and audio here.`);
  const what = { video: 'clips', image: 'pictures', music: 'music', tts: 'voice-overs', sfx: 'sound effects' }[verb];
  const all = workflows().filter((w) => w.reading?.kind === verb);
  const flow = all.find((w) => w.id === ctx.model) ?? (ctx.model ? null : all[0]);
  if (!flow?.reading || !flow.graph) {
    throw new Error(ctx.model ? `There is no ComfyUI workflow "${ctx.model}" that makes ${what}: the person adds one in Studio (Settings → Services → ComfyUI).`
      : `No ComfyUI workflow makes ${what}: the person adds one in Studio (Settings → Services → ComfyUI).`);
  }
  const r = flow.reading;
  const base = await found(ctx.signal);
  if (!base) throw new Error('ComfyUI is not running here: open ComfyUI, or set where it is in Studio (Settings → Services → ComfyUI).');
  const graph = /** @type {Graph} */ (structuredClone(flow.graph));
  const said = /** @type {string[]} */ ([]);

  const prompt = text(verb === 'tts' ? args.text : args.prompt);
  if (verb === 'tts' && args.voice) throw new Error('ComfyUI uses the voice in the workflow. Omit --voice and set the voice in ComfyUI.');
  if (r.prompt.length) {
    if (!prompt) throw new Error(verb === 'tts' ? '--text: give the words to speak.' : '--prompt: say what to make.');
    for (const at of r.prompt) {
      const inputs = graph[at.id].inputs;
      inputs[at.input] = at.mark ? String(inputs[at.input]).replaceAll('{prompt}', prompt) : prompt;
    }
  } else if (prompt && verb !== 'image' && verb !== 'video') {
    throw new Error('Add {prompt} to the text input to use in ComfyUI, then export the workflow again.');
  } else if (prompt) said.push(`${flow.name} takes no prompt: it was left out`);

  /* a clip's first frame, its last, then references; a picture's references */
  const given = verb === 'image' ? list(args.ref) : [text(args['first-frame']), text(args['last-frame']), ...list(args['input-reference'])].filter(Boolean);
  const slots = r.pictures;
  if (given.length < slots.length) {
    throw new Error(verb === 'video'
      ? `${flow.name} makes a clip from ${slots.length === 1 ? 'a picture, its first frame: give it with --first-frame' : 'its first and last frames: give them with --first-frame and --last-frame'}.`
      : `${flow.name} is made from ${slots.length === 1 ? 'a picture' : `${slots.length} pictures`}: give ${slots.length === 1 ? 'it' : 'them'} with --ref.`);
  }
  if (given.length > slots.length) said.push(slots.length ? `${flow.name} takes ${slots.length} picture${slots.length === 1 ? '' : 's'}: the rest were left out` : `${flow.name} takes no pictures: they were left out`);
  for (const [i, id] of slots.entries()) graph[id].inputs.image = await upload(base, given[i] ?? '', ctx);

  /* the shape asked, else a first frame's own */
  let ratio = text(verb === 'image' ? args.ratio : args['aspect-ratio']);
  if ((!ratio || ratio === 'adaptive') && slots.length && given[0]) {
    const size = imageSize(await ctx.read(given[0]));
    ratio = size ? `${size.w}:${size.h}` : '';
  }
  if (r.size && ratio && ratio !== 'adaptive') {
    const size = sizeFor(ratio, r.size, r.step);
    if (size) for (const id of r.sized) Object.assign(graph[id].inputs, size);
  } else if (!r.size && verb === 'video' && text(args['aspect-ratio'])) said.push(`${flow.name} makes the size its workflow says`);
  const asked = number(args.duration);
  if ((verb === 'music' || verb === 'sfx') && args.sec != null) said.push(`${flow.name} uses the length set in ComfyUI`);
  if (verb === 'video' && asked !== null && r.seconds !== null && Math.abs(asked - r.seconds) >= 1) said.push(`${flow.name} makes ${r.seconds} s clips, as its workflow says`);
  for (const seed of r.seeds) graph[seed.id].inputs[seed.input] = Math.floor(Math.random() * 2 ** 48);

  // ComfyUI may already have queued the prompt when cancellation arrives. Return immediately to the
  // caller but keep reading the acknowledgement so we can remove exactly that prompt from the queue.
  ctx.signal.throwIfAborted();
  const submitted = send(base, '/prompt', { method: 'POST', headers: JSON_TYPE, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ prompt: graph, client_id: randomUUID() }) }, ctx).then(async (res) => {
    if (!res.ok) throw new Error(await refusal(res));
    const id = text(/** @type {any} */ (await res.json().catch(() => ({})))?.prompt_id);
    if (!id) throw new Error('ComfyUI did not take the workflow.');
    return id;
  });
  let stopHere = () => {};
  /** @type {Promise<never>} */
  const cancelled = new Promise((_, reject) => {
    stopHere = () => {
      reject(ctx.signal.reason);
      void submitted.then((id) => stop(base, id)).catch(() => {});
    };
    ctx.signal.addEventListener('abort', stopHere, { once: true });
  });
  let entry;
  try {
    const id = await Promise.race([submitted, cancelled]);
    ctx.signal.throwIfAborted();
    ctx.say(`Made by ${flow.name} in ComfyUI (${base}).`);
    entry = await ended(base, id, ctx);
  } finally { ctx.signal.removeEventListener('abort', stopHere); }

  const file = madeFile(entry, verb);
  if (!file && verb !== 'image' && verb !== 'video') throw new Error(`ComfyUI ran ${flow.name} but saved no audio. End the workflow in a Save Audio node.`);
  if (!file) throw new Error(`ComfyUI ran ${flow.name} but saved no ${verb === 'video' ? 'clip' : 'picture'}: end the workflow in a ${verb === 'video' ? 'Save Video' : 'Save Image'} node.`);
  const view = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
  const got = await send(base, `/view?${view}`, {}, ctx);
  if (!got.ok) throw new Error(`ComfyUI made it, but could not give it back (it answered ${got.status}).`);
  let bytes = new Uint8Array(await got.arrayBuffer());
  const ext = extname(file.filename).toLowerCase();
  const pictures = given.slice(0, slots.length);

  if (verb === 'image') {
    const path = landing('image', args.out, ext === '.jpeg' ? 'jpg' : ext.slice(1));
    const made = madePicture({ path, bytes, prompt, provider: 'comfyui', model: flow.id, notes: said });
    return { ...made, index: made.index.map((row) => ({ ...row, from: { ...(/** @type {object} */ (row.from)), ...(pictures.length ? { refs: pictures } : {}) } })) };
  }
  if (verb !== 'video') {
    const path = landing(verb === 'tts' ? 'audio/vo' : `audio/${verb}`, args.out, ext.slice(1));
    const dur = await audioDuration(bytes, ext, ctx.signal);
    const source = { provider: 'comfyui', model: flow.id };
    return {
      files: [{ path, bytes }],
      index: [{ src: path, kind: 'audio', dur, ...(verb === 'tts' ? { text: prompt } : {}),
        from: { mode: 'generate', ...source, prompt } }],
      receipt: { ...source, src: path, dur, ...notes(said) },
    };
  }
  if (ext !== '.mp4') bytes = await asMp4(bytes, ext, ctx.signal);
  const path = landing('video', args.out, 'mp4');
  const facts = mp4Facts(bytes);
  const dur = facts?.seconds ?? r.seconds;
  const sound = hasSound(bytes);
  const [first, last] = r.last ? [pictures[0], pictures.at(-1)] : [pictures[0], undefined];
  return {
    files: [{ path, bytes }],
    index: [{ src: path, kind: 'video', ...(dur ? { dur: round(dur) } : {}), hasAudio: sound, from: {
      mode: 'generate', prompt, provider: 'comfyui', model: flow.id, ...(dur ? { sec: round(dur) } : {}),
      ...(first ? { firstFrame: first } : {}), ...(last ? { lastFrame: last } : {}),
    } }],
    receipt: { provider: 'comfyui', model: flow.id, src: path, ...(dur ? { dur: round(dur) } : {}), hasAudio: sound,
      ...(facts?.w && facts.h ? { width: facts.w, height: facts.h } : {}), ...notes(said) },
  };
}

/** @type {Provider} */
export default {
  id: 'comfyui',
  name: NAME,
  env: '',
  keysUrl: '',
  billingUrl: '',
  /* what its workflows make; with none yet, pictures and clips, so a model menu offers it to set up */
  get verbs() {
    const kinds = /** @type {Verb[]} */ (Object.keys(byKind(now())));
    return kinds.length ? kinds : /** @type {Verb[]} */ (['image', 'video']);
  },
  get models() { return byKind(now()); },
  /* connected while it has a workflow that runs */
  ready: () => Object.keys(byKind(now())).length > 0,
  refresh: async function () { have = workflows(); },
  run,
};

/* ── Settings → Services → ComfyUI ───────────────────────────────────────── */

/** A workflow as Settings shows it: what it makes and takes, or why it cannot be run. @param {Workflow} w */
const shown = (w) => (w.reading ? {
  id: w.id, name: w.name, kind: w.reading.kind, prompt: w.reading.prompt.length > 0, pictures: w.reading.pictures.length, last: w.reading.last,
  size: w.reading.size, seconds: w.reading.seconds,
} : { id: w.id, name: w.name, problem: w.problem, code: w.code });

/** What the card shows: where ComfyUI is (said, or found), whether it answers there, and the workflows. */
async function cardState() {
  const saved = savedAddress();
  let url = saved, running = null;
  if (saved) running = await probe(saved);
  else for (const at of USUAL) { running = await probe(at); if (running) { url = at; break; } }
  have = workflows();
  return { url: url ?? USUAL[0], saved: saved !== null, running, folder: workflowsDir(), workflows: have.map(shown) };
}

/** A name not taken by another workflow: `name`, else `name 2`, `name 3`… @param {string} name @param {string} [but] */
function freeName(name, but) {
  const taken = new Set(workflows().filter((w) => w.id !== but).map((w) => w.id.toLowerCase()));
  let n = 1, next = name;
  while (taken.has(next.toLowerCase())) next = `${name} ${++n}`;
  return next;
}

/**
 * Studio's `/api/providers/comfyui/*` (Settings → Services → ComfyUI). Each answers the card's state:
 *   GET    /api/providers/comfyui                         → { url, saved, running: { version, device, memory } | null,
 *                                                            folder, workflows: [{ id, name, kind, prompt, pictures,
 *                                                            last, size, seconds } | { id, name, problem, code? }] }
 *   PUT    /api/providers/comfyui           { url }       where ComfyUI is ('': where it usually is)
 *   POST   /api/providers/comfyui/workflows { name, workflow }  a workflow added, as ComfyUI exported it (its JSON);
 *                                                         a name taken gets a number after it. One that cannot be
 *                                                         run is refused, saying why (and `code`, a Refusal).
 *   PUT    /api/providers/comfyui/workflows/:id { name }  renamed
 *   DELETE /api/providers/comfyui/workflows/:id          taken away
 * `changed`: called after a change, so what each kind is made with is read again.
 * @param {Req} req @param {Res} res @param {string[]} parts the path after /api/providers/comfyui
 * @param {() => Promise<void>} changed
 */
export async function comfyuiRoute(req, res, parts, changed) {
  const bad = (/** @type {unknown} */ e) => {
    if (e instanceof HttpError) return e;
    const status = /** @type {{ status?: number }} */ (e)?.status ?? 400;
    const code = codeOf(e);
    return new HttpError(status, e instanceof Error ? e.message : String(e), code ? { code } : undefined);
  };
  if (!parts.length && req.method === 'GET') return json(res, 200, await cardState());
  if (!parts.length && req.method === 'PUT') {
    const { url } = /** @type {{ url?: unknown }} */ (await readJson(req));
    try {
      mkdirSync(comfyHome(), { recursive: true });
      if (text(url)) writeFileSync(settingsFile(), `${JSON.stringify({ url: cleanAddress(url) }, null, 2)}\n`);
      else rmSync(settingsFile(), { force: true });
    } catch (e) { throw bad(e); }
    return json(res, 200, await cardState());
  }
  if (parts[0] === 'workflows' && parts.length <= 2) {
    const id = parts[1] ? decodeURIComponent(parts[1]) : null;
    const file = (/** @type {string} */ name) => join(workflowsDir(), `${name}.json`);
    try {
      if (id === null && req.method === 'POST') {
        const input = /** @type {{ name?: unknown, workflow?: unknown }} */ (await readJson(req, 16 << 20));
        const graph = graphOf(input.workflow);
        readWorkflow(graph);
        const name = freeName(cleanName(input.name));
        mkdirSync(workflowsDir(), { recursive: true });
        writeFileSync(file(name), `${JSON.stringify(graph, null, 2)}\n`);
      } else if (id !== null && req.method === 'PUT') {
        const was = workflows().find((w) => w.id === id);
        if (!was) throw Object.assign(new Error('There is no such workflow.'), { status: 404 });
        const wanted = cleanName(/** @type {{ name?: unknown }} */ (await readJson(req)).name);
        if (wanted !== was.id) {
          if (wanted.toLowerCase() !== was.id.toLowerCase() && freeName(wanted, was.id) !== wanted) throw Object.assign(new Error(`There is a workflow named ${wanted} already.`), { status: 400 });
          renameSync(file(was.id), file(wanted));
        }
      } else if (id !== null && req.method === 'DELETE') {
        if (!workflows().some((w) => w.id === id)) throw Object.assign(new Error('There is no such workflow.'), { status: 404 });
        rmSync(file(id), { force: true });
      } else throw Object.assign(new Error('POST a workflow, PUT or DELETE one'), { status: 405 });
    } catch (e) { throw bad(e); }
    have = workflows();
    await changed();
    return json(res, 200, await cardState());
  }
  throw new HttpError(404, 'no such ComfyUI request');
}

// @ts-check
/**
 * Words written by the person's own agent, the one they talk to in the app's chat (`askAgent`, get.mjs): a canvas's
 * text node, a prompt in the library's generation pane. What goes with the request (src/writing-attachments.mjs) is read
 * by Studio's rules for a project's files: text as it is, a picture or a clip looked at (a clip by three of its frames).
 * For a desktop export, Creator Studio can instead send small visual references directly in memory.
 */
import { open, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { WRITING_ATTACHMENT_LIMIT, writingAttachmentKind } from '../../src/writing-attachments.mjs';
import { frame, probe } from './derived.mjs';
import { readable } from './files.mjs';
import { HttpError, errorText, json, readJson } from './http.mjs';
import { TOOL_DIR } from './projects.mjs';

const TEXT_MAX = 20000;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;
/** A project-relative path that stays in the project and out of Studio's own folder. @param {unknown} v */
const projectPath = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1024 && !v.startsWith('/') && !v.includes('\\')
  && !v.split('/').some((part) => part === '..' || part === '' || part === TOOL_DIR);

/**
 * Desktop video exports can live outside a project. Take only the small baseline JPEGs the renderer
 * produces, never a path. Buffer's base64 decoder is tolerant, so require the exact canonical spelling.
 * @param {unknown} data @returns {data is string}
 */
function writingFrame(data) {
  const limit = 256 << 10;
  if (typeof data !== 'string' || data.length < 4 || data.length > Math.ceil(limit / 3) * 4) return false;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length < 4 || bytes.length > limit || bytes.toString('base64') !== data ||
    bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;

  let components = 0, quantization = false, huffman = false;
  for (let at = 2; at + 4 < bytes.length - 2;) {
    if (bytes[at] !== 0xff) return false;
    const marker = bytes[at + 1], length = bytes.readUInt16BE(at + 2);
    const next = at + 2 + length;
    if (length < 2 || next >= bytes.length - 2) return false;
    if (marker === 0xc0) {
      if (components || length < 11 || bytes[at + 4] !== 8) return false;
      const h = bytes.readUInt16BE(at + 5), w = bytes.readUInt16BE(at + 7);
      components = bytes[at + 9];
      if (!w || !h || w > 640 || h > 640 || ![1, 3].includes(components) || length !== 8 + components * 3) return false;
    } else if (marker === 0xdb) quantization = true;
    else if (marker === 0xc4) huffman = true;
    else if (marker === 0xda) {
      if (!components || !quantization || !huffman || length !== 6 + components * 2 || bytes[at + 4] !== components) return false;
      // A single scan. FF in the compressed data is stuffed with 00 or marks a restart.
      for (let i = next; i < bytes.length - 2; i++) {
        if (bytes[i] !== 0xff) continue;
        const after = bytes[++i];
        if (after !== 0 && (after < 0xd0 || after > 0xd7)) return false;
      }
      return true;
    } else if (marker === 0xe2) {
      // Chromium includes an ICC profile when the canvas draws a decoded image.
      if (length < 16 || bytes.toString('latin1', at + 4, at + 16) !== 'ICC_PROFILE\0') return false;
    } else if (marker !== 0xe0 && marker !== 0xdd) return false;
    at = next;
  }
  return false;
}

/** Read files through Studio's project path rules and describe visual attachments in prompt-image order.
 * @param {string} root @param {string[]} paths
 */
async function writingReferences(root, paths) {
  /** @type {import('./get.mjs').WritingImage[]} */
  const images = [];
  /** @type {string[]} */
  const references = [];
  for (const path of paths) {
    const name = basename(path);
    try {
      const kind = writingAttachmentKind(path);
      if (kind === 'text') {
        const source = readable(root, path);
        if (!(await stat(source)).isFile()) throw new Error('Expected a file.');
        const file = await open(source, 'r');
        try {
          const limit = 64 << 10;
          const data = Buffer.alloc(limit + 1);
          const { bytesRead } = await file.read(data, 0, data.length, 0);
          if (bytesRead > limit) throw new Error('Text attachments can be up to 64 KiB.');
          const encoding = data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : data[0] === 0xfe && data[1] === 0xff ? 'utf-16be' : 'utf-8';
          references.push(`Text attachment ${JSON.stringify(name)}:\n${new TextDecoder(encoding, { fatal: true }).decode(data.subarray(0, bytesRead))}`);
        } finally { await file.close(); }
      } else if (kind) {
        const duration = kind === 'video' ? Number((await probe(root, path)).duration) : 0;
        const times = duration >= 1 ? [0, duration / 2, duration * 0.85] : [0];
        const frames = await Promise.all(times.map(async (seconds) => ({ seconds, bytes: await frame(root, path, seconds * 1000, 640) })));
        const labels = [];
        for (const { seconds, bytes } of frames) {
          if (!bytes.length) continue;
          if (bytes.length > (5 << 20)) throw new Error('The image is too large.');
          images.push({ mimeType: 'image/jpeg', data: bytes.toString('base64') });
          labels.push(kind === 'video' ? `image ${images.length} at ${seconds.toFixed(2)}s` : `image ${images.length}`);
        }
        if (!labels.length) throw new Error('No picture could be decoded.');
        references.push(`${kind === 'video' ? 'Video reference frames from' : 'Image attachment'} ${JSON.stringify(name)}: ${labels.join(', ')}.`);
      } else throw new Error('Unsupported attachment type.');
    } catch (error) {
      throw new HttpError(422, `Could not read attachment “${name}”: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { images, references };
}

/**
 * Words written by the person's own agent (an app with a chat, `askAgent`), for a canvas's text node or a prompt in the
 * library's generation pane: POST a project's `agent-write` { prompt, inputs: [the words given with it], model?,
 * attachments?: [project paths] or frames?: [small base64 JPEGs], stream?, light? } → { text }. With `stream`, a line of
 * JSON for each piece as it comes, then the whole. `light`: quick work, at the model's lightest thinking.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} rest
 * @param {import('./get.mjs').AskAgent | undefined} askAgent
 * @param {string} [root]
 */
export async function agentWriteRoute(req, res, rest, askAgent, root = '') {
  if (rest !== 'agent-write' || req.method !== 'POST') return false;
  const body = /** @type {{ prompt?: unknown, inputs?: unknown, model?: unknown, attachments?: unknown, frames?: unknown, stream?: unknown, light?: unknown }} */ (await readJson(req));
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, TEXT_MAX) : '';
  const inputs = (Array.isArray(body.inputs) ? body.inputs : []).filter((i) => typeof i === 'string' && i.trim()).slice(0, 20).map((i) => /** @type {string} */ (i).slice(0, TEXT_MAX));
  const paths = body.attachments ?? [];
  if (!Array.isArray(paths) || paths.length > WRITING_ATTACHMENT_LIMIT || !paths.every(projectPath)) throw new HttpError(400, 'invalid writing attachments');
  const frames = body.frames === undefined ? [] : body.frames;
  if (!Array.isArray(frames) || frames.length > 3 || (frames.length && paths.length) || !frames.every(writingFrame)) {
    throw new HttpError(400, 'invalid writing frames');
  }
  if (!prompt && !inputs.length && !paths.length && !frames.length) throw new HttpError(400, 'say what to write');
  const model = body.model;
  if (model !== undefined && (!isRecord(model) || !isId(model.agent) || !isRecord(model.options)
    || !Object.values(model.options).every((value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'))) {
    throw new HttpError(400, 'invalid writing model');
  }
  if (!askAgent) throw new HttpError(409, 'Writing is done by your agent, in the app with a chat.', { code: 'no-agent' });
  const { images, references } = await writingReferences(root, [...new Set(paths)]);
  if (frames.length) {
    for (const data of frames) images.push({ mimeType: 'image/jpeg', data });
    references.push('Video reference frames in chronological order: ' + frames.map((_, i) => 'image ' + (i + 1)).join(', ') + '.');
  }
  const ask = ['Write what the person asks, for a text node on the canvas of their film project (a script, a shot list, a prompt, a description).',
    'Answer with the text itself, in the language they ask in, with no preamble and no closing remark. Markdown headings, bold and lists are fine.',
    ...(inputs.length ? ['', 'What is wired into it:', ...inputs.map((i, n) => `[${n + 1}] ${i}`)] : []),
    ...(references.length ? ['', 'Reference attachments (image numbers are in the order supplied):', ...references] : []),
    '', 'What they ask:', prompt || 'Write it from the provided references.'].join('\n');
  const writingModel = /** @type {import('./get.mjs').WritingModel | undefined} */ (model);
  if (body.stream === true) {
    /* as it comes: a line of JSON for each piece ({ delta }), then the whole ({ text }) or why not ({ error, code? });
       stopped when the person goes (the request closed) */
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableFinished) stop.abort(); });
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
    const line = (/** @type {Record<string, unknown>} */ value) => { if (!res.writableEnded) res.write(`${JSON.stringify(value)}\n`); };
    try {
      const text = await askAgent(ask, stop.signal, writingModel, images, (delta) => line({ delta }));
      line({ text: text.trim() });
    } catch (e) {
      const code = /** @type {{ code?: unknown }} */ (e)?.code;
      if (!stop.signal.aborted) line({ error: errorText(e), ...(code ? { code: String(code) } : {}) });
    }
    res.end();
    return true;
  }
  try {
    json(res, 200, { text: (await askAgent(ask, undefined, writingModel, images, undefined, { light: body.light === true })).trim() });
  } catch (e) {
    if (/** @type {{ code?: unknown }} */ (e)?.code === 'no-agent') throw new HttpError(409, e instanceof Error ? e.message : String(e), { code: 'no-agent' });
    throw e;
  }
  return true;
}

// @ts-check
/**
 * POST /api/plugins/sound/projects/:project/repair-preview and …/repair-render: a passage repaired to listen to, and the
 * whole recording repaired into a file of the project's (server/repair.mjs).
 * `analyzeRecording` measures a source for the plugin's own action: { src, from?, to?, stream? } in source seconds,
 * before the edit's speed, volume and fades. It reads local media and any existing transcription only.
 */
import { readFile, stat } from 'node:fs/promises';
import { clipKind } from 'openfilm/kernel/media-kind';
import { cuePlain, readVtt, voiceTranscriptText } from 'openfilm/kernel/webvtt';
import { measure, summarize } from './server/analysis.mjs';
import { audioFacts, repairRoute } from './server/repair.mjs';

/** @typedef {import('openfilm/plugin-server').PluginStudio} Studio */

/** A sidecar times the first stream only. Ignore one left from an earlier take.
 * @param {Pick<Studio, 'readable'>} studio @param {string} root @param {string} src @param {number} modified
 */
async function transcript(studio, root, src, modified) {
  const name = src.replace(/\.[^./]+$/, '.vtt');
  try {
    const file = studio.readable(root, name);
    const info = await stat(file);
    if (!info.isFile() || info.size > 4 << 20 || info.mtimeMs < modified) return [];
    const { cues } = readVtt(voiceTranscriptText(name, await readFile(file, 'utf8')));
    return cues.filter((cue) => cue.end > cue.start && cuePlain(cue.text).trim());
  } catch { return []; }
}

/** @param {Pick<Studio, 'readable'|'HttpError'|'waitForFfmpeg'>} studio @param {string} path
 * @param {{src:string, stream?:number, from?:number, to?:number}} input @param {AbortSignal} signal */
export async function analyzeRecording(studio, path, input, signal) {
  const { src, from = 0, stream = 1 } = input;
  const kind = clipKind(src);
  if ((kind !== 'video' && kind !== 'sound') || /^[a-z][a-z0-9+.-]*:/i.test(src)
    || !Number.isInteger(stream) || stream < 1 || stream > 64
    || !Number.isFinite(from) || from < 0) {
    throw new studio.HttpError(400, 'Choose a project sound or video, an audio stream and a source time range.');
  }
  const file = studio.readable(path, src);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new studio.HttpError(404, 'The source file is unavailable.');
  await studio.waitForFfmpeg?.(signal);
  const to = input.to === undefined ? (await audioFacts(file, stream, signal)).duration : input.to;
  if (!Number.isFinite(to) || to <= from || to > 1e9 || to - from > 86_400) {
    throw new studio.HttpError(400, 'Choose an end after the start, up to 24 hours of audio.');
  }
  const [levels, cues] = await Promise.all([
    measure(file, stream, from, to, signal, studio.HttpError),
    stream === 1 ? transcript(studio, path, src, info.mtimeMs) : [],
  ]);
  return { src, stream, from, to, ...summarize(levels, from, to, cues) };
}

/** @type {Set<AbortController>} */
const pending = new Set();

/** The plugin host calls this when Sound is turned off. */
export function close() {
  for (const controller of pending) controller.abort();
}

/** @param {Studio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export default (studio) => ({
  'POST /projects/:project/repair-preview': repairRoute(studio, pending, true),
  'POST /projects/:project/repair-render': repairRoute(studio, pending, false),
});

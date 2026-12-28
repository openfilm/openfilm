// @ts-check
/**
 * Settings → Services → Local services. Provider models live in the shared library (src/local-models.mjs).
 * Film effects have their own cache (vision-store.mjs) and load on demand, without an on/off switch.
 *
 *   GET    /api/local-models                every model, with where it stands (shown)
 *   POST   /api/local-models/<id>/install   check this computer again, then fetch; GET says how far it is
 *   POST   /api/local-models/<id>/dictate   a short WebM recording to editable text, on this computer only
 *   PUT    /api/local-models/<id>           { on }: used or not (provider models only)
 *   DELETE /api/local-models/<id>           uninstall, or cancel a provider download
 *
 * Local services runs transcripts and pictures' backgrounds (providers/local.mjs); one coming, going
 * or turned on or off moves what Settings → Services chose for its kind (providers/index.mjs localModelsChanged).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { libraryCache } from './library.mjs';
import { installVisionModel, removeVisionModel, visionStoreDir, visionStoreModels } from './vision-store.mjs';
import { modelBuiltIn, modelBytesHere, modelEntries, modelEntry, modelError, modelFailed, modelFetching, modelOn, modelReady, removeModel, setModelOn } from '../../src/local-models.mjs';
import { localModelsChanged } from './providers/index.mjs';
import { readSettings } from './keys.mjs';
import { localDictation } from './local-dictation.mjs';

/**
 * What a model is, for its page: what it is for (`kind`), who made it and where they publish it, its license, and
 * about how much memory it takes while it runs (measured).
 * @typedef {{ kind: 'asr' | 'cutout', name: string, by: string, site: string, license: string, memoryMb: number }} About
 */

/** @type {Record<string, About>} */
const ABOUT = {
  // SenseVoice is offered only for dictation. The media provider needs word timings for subtitles.
  'sensevoice-small': { kind: 'asr', name: 'SenseVoiceSmall', by: 'Alibaba', site: 'huggingface.co/FunAudioLLM/SenseVoiceSmall', license: 'FunASR Model License v1.1', memoryMb: 1600 },
  'whisper-small': { kind: 'asr', name: 'Whisper Small', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT', memoryMb: 2500 },
  'whisper-large-v3-turbo': { kind: 'asr', name: 'Whisper Large v3 Turbo', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT', memoryMb: 8000 },
  'birefnet-lite': { kind: 'cutout', name: 'BiRefNet Lite', by: 'Nankai University', site: 'github.com/ZhengPeng7/BiRefNet', license: 'MIT', memoryMb: 2600 },
};

/** The models offered as providers. */
export function localModels() {
  return modelEntries().filter((m) => Object.hasOwn(ABOUT, m.id)).map((m) => {
    const ready = modelReady(m);
    const coming = !ready && modelFetching(m);
    const bytes = m.files.reduce((n, f) => n + f.bytes, 0);
    const here = ready ? bytes : modelBytesHere(m, coming);
    return {
      id: m.id,
      ...ABOUT[m.id],
      bytes,
      requiredDiskBytes: bytes - here,
      installed: ready,
      on: ready && modelOn(m),
      builtIn: ready && modelBuiltIn(m),
      ...(coming ? { installing: { bytes: here } } : {}),
      /* its last download failed (offline, or a file that did not check) */
      ...(!ready && !coming && modelFailed(m) ? { failed: true, error: modelError(m) } : {}),
    };
  });
}

/** Check the destination volume, including a custom cache that doesn't exist yet. Never create it to inspect it. */
async function diskAt(/** @type {string} */ folder) {
  let path = resolve(folder);
  for (;;) {
    try {
      const { dev } = await fs.stat(path);
      const { bavail, bsize } = await fs.statfs(path);
      return bsize > 0 && Number.isFinite(bavail * bsize) ? { dev, free: Math.max(0, bavail * bsize) } : null;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT' || dirname(path) === path) return null;
      path = dirname(path);
    }
  }
}

/** Both caches can be on the same volume. Reserve only bytes still to come for active downloads on that volume.
 * Memory figures are measured working sets. Compare to physical RAM, not transient free memory or a guessed GPU size. */
async function catalog() {
  const [library, vision] = await Promise.all([diskAt(resolve(libraryCache(), 'models')), diskAt(visionStoreDir())]);
  const device = {
    platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model.trim() ?? '',
    totalMemoryBytes: os.totalmem(), freeDiskBytes: library?.free ?? null, visionFreeDiskBytes: vision?.free ?? null,
  };
  const entries = [...localModels(), ...visionStoreModels()];
  const disk = (/** @type {typeof entries[number]} */ m) => 'vision' in m ? vision : library;
  /** @type {Map<number, number>} */
  const reserved = new Map();
  for (const model of entries) {
    const volume = disk(model);
    if (volume && model.installing) reserved.set(volume.dev, (reserved.get(volume.dev) ?? 0) + model.requiredDiskBytes);
  }
  const models = entries.map((m) => {
    const volume = disk(m);
    const needs = m.requiredDiskBytes + (volume && !m.installing ? reserved.get(volume.dev) ?? 0 : 0);
    let compatibility = 'ok';
    if (volume && !m.installed && needs > volume.free) compatibility = 'disk';
    else if (m.memoryMb && device.totalMemoryBytes > 0 && m.memoryMb * 1e6 > device.totalMemoryBytes) compatibility = 'memory';
    else if (!volume || (m.memoryMb && !device.totalMemoryBytes)) compatibility = 'unknown';
    // Leave some room for the OS and the editor. This is advice, not a hard minimum.
    else if (m.memoryMb && device.totalMemoryBytes - m.memoryMb * 1e6 < 2e9) compatibility = 'tight';
    return { ...m, compatibility };
  });
  return { models, device };
}

async function respond(/** @type {import('./http.mjs').Res} */ res, enable = false) {
  /* Capture readiness first: a download can finish while provider settings are read. Never report a model as
     installed before the provider refresh below has had a chance to select it for its kind. */
  const snapshot = await catalog();
  const settings = await localModelsChanged(enable);
  if (settings.off) for (const m of snapshot.models) if (!('vision' in m)) m.on = false;
  const ready = snapshot.models.filter((m) => m.kind === 'asr' && m.on);
  const preferredAsr = ready.find((m) => m.id === 'sensevoice-small')?.id ??
    ready.find((m) => m.id === settings.asr)?.id ?? ready[0]?.id ?? null;
  return json(res, 200, { ...snapshot, preferredAsr });
}

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 */
export async function localModelsRoute(req, res, parts) {
  if (!parts.length && req.method === 'GET') return respond(res);
  const id = parts[0];
  const m = Object.hasOwn(ABOUT, id) ? modelEntry(id) : null;
  if (parts.length === 2 && parts[1] === 'dictate' && req.method === 'POST') {
    if (!m || ABOUT[id].kind !== 'asr') throw new HttpError(404, 'no such speech model');
    if (!modelReady(m) || !modelOn(m) || (await readSettings()).off?.includes('local')) {
      throw new HttpError(409, 'Enable a local speech model first', { code: 'unavailable' });
    }
    return localDictation(req, res, id);
  }
  if (parts.length === 2 && parts[1] === 'install' && req.method === 'POST') {
    const snapshot = await catalog();
    const item = snapshot.models.find((entry) => entry.id === id);
    if (!item) throw new HttpError(404, 'no such model');
    const code = item.compatibility;
    if (!item.installed && !item.installing && (code === 'disk' || code === 'memory')) {
      throw new HttpError(409, code === 'disk' ? 'Not enough disk space' : 'Not enough memory', { code, ...snapshot });
    }
    if (m) {
      setModelOn(true, m);
      return respond(res, true);
    }
    installVisionModel(id);
  } else if (parts.length === 1 && req.method === 'PUT') {
    if (!m) {
      if (visionStoreModels().some((entry) => entry.id === id)) throw new HttpError(409, 'film effects load on demand');
      throw new HttpError(404, 'no such model');
    }
    const { on } = /** @type {{ on?: unknown }} */ (await readJson(req) ?? {});
    if (typeof on !== 'boolean') throw new HttpError(400, 'on: true or false');
    if (on && !modelReady(m)) throw new HttpError(409, 'install it first');
    setModelOn(on, m);
    return respond(res, on);
  } else if (parts.length === 1 && req.method === 'DELETE') {
    if (!m) removeVisionModel(id);
    else {
      if (modelBuiltIn(m)) throw new HttpError(409, 'it is part of this checkout');
      removeModel(m);
    }
  } else throw new HttpError(404, 'no such thing');
  return respond(res);
}

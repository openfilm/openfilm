// @ts-check
/**
 * Project color provenance ledger stored at `<project>/.openfilm/color-provenance.json`.
 *
 * All reads/writes go through Studio's server route (`/api/projects/:id/color-provenance`) and the
 * shared `appendProjectProvenance` helper so both the Cut panel and agent `cut.color-set` actions
 * serialize through a single in-process queue without clobbering each other's entries.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COLOR_RULES_VERSION } from '../../src/color/preset.mjs';
import { writeAtomic } from './atomic.mjs';
import { HttpError, json, readJson } from './http.mjs';

const PROVENANCE_DIR = '.openfilm';
const PROVENANCE_FILE = '.openfilm/color-provenance.json';
const MAX_ENTRIES = 100;

/** @param {string} text */
const revOfText = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

/** @param {unknown} v @returns {v is Record<string, any>} */
function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/**
 * Serializes provenance read-modify-write operations in-process so concurrent agent and panel
 * updates never overwrite each other's entries.
 * @template T
 * @param {() => Promise<T> | T} fn
 * @returns {Promise<T>}
 */
export function enqueueProv(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

/**
 * Reads `<root>/.openfilm/color-provenance.json`.
 * Returns `{ data: null, rev: null }` when absent; throws `HttpError(500)` on malformed JSON.
 * @param {string} root
 * @returns {{ data: Record<string, any> | null, rev: string | null }}
 */
export function readProjectProvenance(root) {
  const file = join(root, PROVENANCE_FILE);
  if (!existsSync(file)) return { data: null, rev: null };
  const text = readFileSync(file, 'utf8');
  /** @type {Record<string, any>} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(500, 'color-provenance.json is corrupted');
  }
  return { data: parsed, rev: revOfText(text) };
}

/**
 * Appends a single provenance entry to `<root>/.openfilm/color-provenance.json` inside the serial queue.
 * Refuses to overwrite a corrupted JSON file (`HttpError(500)`).
 * @param {string} root
 * @param {Record<string, any>} entry
 * @returns {Promise<{ entry: Record<string, any>, rev: string, data: { rulesVersion: string, entries: Record<string, any>[] } }>}
 */
export async function appendProjectProvenance(root, entry) {
  return enqueueProv(async () => {
    const file = join(root, PROVENANCE_FILE);
    /** @type {Record<string, any>[]} */
    let oldEntries = [];
    if (existsSync(file)) {
      const raw = readFileSync(file, 'utf8');
      if (raw.trim().length > 0) {
        /** @type {any} */
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          throw new HttpError(500, 'color-provenance.json is corrupted');
        }
        oldEntries = Array.isArray(parsed?.entries) ? parsed.entries : [];
      }
    }

    const source = entry?.source === 'agent' || entry?.source === 'panel' ? entry.source : 'panel';
    const id = typeof entry?.id === 'string' && entry.id.trim() ? entry.id : randomBytes(4).toString('hex');
    const at = typeof entry?.at === 'string' && entry.at.trim() ? entry.at : new Date().toISOString();
    const rulesVersion = typeof entry?.rulesVersion === 'string' && entry.rulesVersion.trim()
      ? entry.rulesVersion
      : COLOR_RULES_VERSION;

    const cleanEntry = {
      ...entry,
      id,
      at,
      source,
      rulesVersion,
    };

    const next = {
      rulesVersion,
      entries: [cleanEntry, ...oldEntries].slice(0, MAX_ENTRIES),
    };

    mkdirSync(join(root, PROVENANCE_DIR), { recursive: true });
    const outText = `${JSON.stringify(next, null, 2)}\n`;
    await writeAtomic(file, outText, 'utf8');
    return { entry: cleanEntry, rev: revOfText(outText), data: next };
  });
}

/**
 * Studio HTTP route handler for `/api/projects/:id/color-provenance`.
 * @param {import('./http.mjs').Req} req
 * @param {import('./http.mjs').Res} res
 * @param {string} projectRoot
 * @param {string} rest
 * @returns {Promise<boolean>}
 */
export async function colorProvenanceRoute(req, res, projectRoot, rest) {
  if (rest !== 'color-provenance') return false;
  if (req.method === 'GET') {
    json(res, 200, readProjectProvenance(projectRoot));
    return true;
  }
  if (req.method === 'POST') {
    const body = await readJson(req);
    const entry = body?.entry;
    if (!isPlainObject(entry)) {
      throw new HttpError(400, 'entry object required');
    }
    const out = await appendProjectProvenance(projectRoot, entry);
    json(res, 200, out);
    return true;
  }
  return false;
}

// @ts-check
/**
 * What a plugin learnt of a project for the projects list, kept in Studio's folder of it (`.openfilm/cache/facts.json`):
 * the film library keeps its film's length there (`duration`, in seconds) once Studio drew it. Each fact holds while
 * the files it was learnt from are as they were then (`of`: a file of the project and its modification time and size
 * when it was learnt); once one changed or went, the facts are not told. The kernel reads them without knowing what
 * they are of.
 */
import { readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeAtomic } from './atomic.mjs';
import { PROJECT_DIR } from '../../src/project-folder.mjs';

// Official desktop packages opt in explicitly. Development and npm builds do not report previews.
const referralReceipts = (() => {
  const setting = process.env.OPENFILM_FESTIVAL_2027 ?? process.env.VITE_OPENFILM_FESTIVAL_2027;
  if (setting != null) return setting === '1';
  try { return JSON.parse(readFileSync(new URL('../../product.json', import.meta.url), 'utf8')).desktop?.festival2027 === true; }
  catch { return false; }
})();

const FACTS = ['cache', 'facts.json'];
const keyOf = (/** @type {{ mtimeMs: number, size: number }} */ info) => `${info.mtimeMs}:${info.size}`;

/**
 * Keep `facts` of the project at `root`, learnt from `of` (each a file of it, with its stat as it was read then).
 * @param {string} root @param {Record<string, unknown>} facts @param {Record<string, { mtimeMs: number, size: number }>} of
 */
export async function writeProjectFacts(root, facts, of) {
  const file = join(root, PROJECT_DIR, ...FACTS);
  await mkdir(dirname(file), { recursive: true });
  await writeAtomic(file, JSON.stringify({ ...facts, of: Object.fromEntries(Object.entries(of).map(([path, info]) => [path, keyOf(info)])) }));
  // Referral attribution must never delay or fail preview generation.
  if (referralReceipts) {
    void import('./festival-preview.mjs').then(m => m.reportPreview(root, facts, of)).catch(() => {});
  }
}

/** The facts kept of the project at `root`, while the files they were learnt from are as they were; else none. @param {string} root @returns {Record<string, unknown>} */
export function readProjectFacts(root) {
  try {
    const { of, ...facts } = JSON.parse(readFileSync(join(root, PROJECT_DIR, ...FACTS), 'utf8'));
    for (const [path, key] of Object.entries(of && typeof of === 'object' ? of : {})) {
      if (path.split('/').includes('..') || keyOf(statSync(join(root, path))) !== key) return {};
    }
    return facts;
  } catch { return {}; }
}

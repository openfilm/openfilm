// @ts-check
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { chainOf, ownLayer } from 'openfilm/color';
import { revOf } from './film.mjs';

/**
 * Resolves `rel` strictly inside `root`, rejecting absolute paths, NUL bytes, and `..` traversal.
 * @param {string} root
 * @param {string} rel
 * @returns {string | null}
 */
export function safePath(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.startsWith('/') || rel.startsWith('\\') || rel.includes('\0')) return null;
  const absRoot = resolve(root);
  const abs = resolve(absRoot, rel);
  const back = relative(absRoot, abs);
  if (!back || back === '..' || back.startsWith('../') || back.startsWith('..\\') || isAbsolute(back)) return null;
  return abs;
}

/**
 * Creates a synchronous UTF-8 file reader confined inside `root`.
 * @param {string} root
 * @returns {(rel: string) => string | null}
 */
export function readTextAt(root) {
  return (rel) => {
    const abs = safePath(root, rel);
    if (!abs) return null;
    try { return readFileSync(abs, 'utf8'); } catch { return null; }
  };
}

/**
 * Bind the raw target IDs, active and bypassed grades, and their files. Exclude
 * timestamps, read receipts and other ledger bookkeeping from this revision.
 *
 * @param {string} filmRev
 * @param {readonly any[]} targetClips
 * @param {(rel: string) => string | null} readText
 * @param {Record<string, any>} [entries]
 * @returns {string}
 */
export function computeStateRev(filmRev, targetClips, readText, entries = {}) {
  /** @type {Set<string>} */
  const paths = new Set();
  for (const clip of targetClips) {
    paths.add(ownLayer(clip.id));
    /* All chain .ctf layers (fx-*, shot-*, match-*, shared filters, in/out) and LUT cubes: editing an fx layer's
       content without changing its URL must still change stateRev so baseRev optimistic locking never misses it. */
    for (const p of chainOf(clip.style)) {
      if (/\.(?:ctf|cube)$/i.test(p)) paths.add(p);
    }
  }
  const ids = [...new Set(targetClips.map(c => c.id))].sort();
  const filters = Object.keys(entries).sort().flatMap(key => {
    const e = entries[key];
    const targets = ids.filter(id => e.scopeClipIds?.includes(id));
    if (!targets.length) return [];
    for (const path of [e.layerPath, ...e.linkedAfterUrls ?? [], ...e.lutSources ?? []]) if (path) paths.add(path);
    return [[key, e.layerPath, e.familyId, e.label, e.origin, e.editedByPerson, e.amount, e.baseParams,
      e.linkedAfterUrls, e.lutSources, e.presetId, e.styleBatch, e.groupScope, [...e.scopeClipIds].sort(),
      targets.map(id => [id, e.disabledClipIds?.includes(id), e.lockedClipIds?.includes(id),
        e.styleClipIds?.includes(id), e.positions?.[id], e.slots?.[id]])]];
  });
  const files = [...paths].sort().map((p) => {
    const t = readText(p);
    return [p, t == null ? null : revOf(t)];
  });
  return createHash('sha256')
    .update(JSON.stringify({ filmRev, ids, filters, files }), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

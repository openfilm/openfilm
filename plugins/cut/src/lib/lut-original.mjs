import { chainOf, detachedLuts, identityCubeText, lutParts, mixCubeText, mixProtectedCubeText, sha256Hex } from 'openfilm/color';
import { contentDigest } from 'openfilm/kernel/color-ledger-params';

/** @typedef {{layerPath: string, filterId: string, amount: number, linkedAfterUrls: string[], lutSources?: string[]}} LutEntry */
/** @typedef {(path: string) => string | null | undefined | Promise<string | null | undefined>} ReadLut */

/** The two LUT mixers and the old zero-strength writer stamp their output.
 * Renaming it with a SHA prefix or storing it in a sidecar does not undo the mix.
 * @param {string} text
 */
export function isBakedLut(text) {
  return /^\s*TITLE\s+"OpenFilm LUT (?:mix|identity)"\s+LUT_3D_SIZE\s+\d+\b/.test(text);
}

/** @param {string} path */
export function legacyLutDigest(path) {
  return /^looks\/luts\/of-([a-f0-9]{16})\.cube$/.exec(lutParts(path).file)?.[1];
}

/** Old capsules wrote of-<contentDigest>.cube without the source name. Only trust
 * a source on this clip that reproduces the actual file, including its skin mix.
 * @param {string} path @param {ReadLut} read
 * @param {{style?: string | null}} [clip] @param {Record<string, LutEntry>} [entries]
 */
export async function resolveLutOriginal(path, read, clip, entries = {}) {
  /** @type {ReturnType<typeof lutParts> & { text?: string }} */
  const parts = lutParts(path);
  const digest = legacyLutDigest(path);
  if (!digest) return parts;
  const baked = await read(parts.file);
  if (!baked) return null;
  // A real import named of.cube carries its SHA-256 prefix, like any other import.
  if ((await sha256Hex(baked)).startsWith(digest)) return isBakedLut(baked) ? null : parts;
  if (parts.file !== path || contentDigest(baked) !== digest) return null;

  const chain = chainOf(clip?.style), detached = detachedLuts(clip?.style);
  if (!chain.includes(path)) return null;
  let found = null;
  for (const entry of Object.values(entries)) {
    if (!entry || !chain.includes(entry.layerPath) || detached.includes(entry.filterId)) continue;
    const { amount, linkedAfterUrls, lutSources } = entry;
    if (!Array.isArray(linkedAfterUrls) || !Number.isFinite(amount) || amount < 0 || amount >= 1) continue;
    for (const [i, linked] of linkedAfterUrls.entries()) {
      // The persisted snapshot may retain the original link instead of the rendered one.
      const source = lutSources?.[i] ?? linked;
      if (linked !== path && linked !== source) continue;
      if (typeof source !== 'string' || !/^looks\/luts\/[^/\\]+\.cube$/i.test(source)) continue;
      const { file, strength, skin } = lutParts(source);
      const hash = /-([a-f0-9]{16})\.cube$/i.exec(file)?.[1];
      const original = await read(file);
      if (!original || isBakedLut(original) || (hash && !(await sha256Hex(original)).startsWith(hash.toLowerCase()))) continue;
      try {
        const recorded = source === file ? original : await read(source);
        const input = mixProtectedCubeText(original, strength, skin);
        const matches = (/** @type {string} */ text) => (recorded == null || recorded === text) && mixCubeText(text, amount) === baked;
        if (!matches(input)) {
          if (!/-k\d+\.cube$/i.test(source)) continue;
          const old = strength ? mixCubeText(original, strength / 100) : identityCubeText(33, 'OpenFilm LUT identity');
          if (!matches(old)) continue;
        }
      } catch { continue; }
      const effective = strength * amount;
      if (found && (found.file !== file || found.strength !== effective || found.skin !== skin)) return null;
      found = { file, strength: effective, skin, text: original };
    }
  }
  return found;
}

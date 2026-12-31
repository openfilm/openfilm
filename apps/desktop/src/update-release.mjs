/**
 * The same numbered build can go from beta to stable without another install. Remember which versions
 * this computer has seen on beta ahead of stable, including one it might install on quit. A preference
 * change says nothing about the running build, and a rollback cannot turn a stable release back into a beta.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isNewer } from './update-controller.mjs';
import { parseFeedVersion } from './update-linux.mjs';

const numbered = (value) => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);

export function createReleaseStatus({ dataDir, version, feedUrl, fetch, platform = process.platform }) {
  const file = join(dataDir, 'update-releases.json');
  let stable = null;
  const betas = new Set();
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (numbered(saved.stable) && Array.isArray(saved.betas)) {
      stable = saved.stable;
      for (const beta of saved.betas) {
        if (numbered(beta) && isNewer(beta, stable)) betas.add(beta);
      }
    }
  } catch { /* No confirmed releases yet. */ }

  const read = async (channel) => {
    if (!feedUrl) return null;
    const suffix = platform === 'darwin' ? '-mac' : platform === 'linux' ? '-linux' : '';
    try {
      const response = await fetch(`${feedUrl}/${channel}${suffix}.yml`, {
        cache: 'no-store', signal: AbortSignal.timeout(3000),
      });
      return response.ok ? parseFeedVersion(await response.text()) : null;
    } catch { return null; } // A missing label must never fail an update.
  };

  return {
    // Only numbered builds need a badge. An explicit prerelease suffix already appears in the version text.
    get isBetaBuild() { return betas.has(version); },
    /** Reuse the updater's feed. Only look up the other one when the build might be beta. */
    async refresh(channel, offered) {
      // While an update waits to install, recheck only outstanding betas (including the pending one).
      if (!channel && !betas.size) return;
      if (channel === 'beta' && stable && !isNewer(offered, stable) && !betas.size) return;
      const latest = channel === 'stable' ? offered : await read('latest');
      if (!numbered(latest)) return;
      const previous = stable;
      if (!stable || isNewer(latest, stable)) stable = latest;
      for (const beta of betas) {
        if (!isNewer(beta, stable)) betas.delete(beta);
      }
      let beta = channel === 'beta' ? offered : null;
      if (channel === 'stable' && isNewer(version, stable) && !betas.has(version)) {
        // A manual install, or a beta still running after the user switched to stable.
        beta = await read('beta');
      }
      const added = numbered(beta) && isNewer(beta, stable) && !betas.has(beta);
      if (added) betas.add(beta);
      if (stable !== previous || added) {
        try { writeFileSync(file, JSON.stringify({ stable, betas: [...betas] }) + '\n'); }
        catch { /* Keep the result for this run. */ }
      }
    },
  };
}

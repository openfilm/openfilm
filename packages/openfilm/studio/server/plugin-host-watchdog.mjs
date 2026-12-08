// @ts-check
/**
 * The plugin host's watchdog (plugin-host-main.mjs), as VS Code's "extension host unresponsive": a thread of its own
 * that sees when the host's main thread stops beating (it answers nothing: a plugin computes, or waits on something
 * that never comes back, without letting go). Stuck for STUCK_MS, it records a second of what the main thread runs
 * (V8's profiler, through the inspector, which reaches a thread that runs) and tells Studio which plugin it was, by the
 * folder of the code it ran (the first plugin's code in each sample's stack, whatever it called), the plugin's function
 * it was in (`where`) and the functions that took the most themselves (`top`): `POST <studio>/api/plugin-host/stuck`
 * with the host's secret, `{ ms, plugin, share, where, top }`. Once for each time it is stuck.
 */
import { Session } from 'node:inspector/promises';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

/** How long the main thread answers nothing before it is looked into. */
const STUCK_MS = 5000;
/** How long what it runs is recorded. */
const RECORD_MS = 1000;

const { beat, studio, secret } = /** @type {{ beat: BigInt64Array, studio: string, secret: string }} */ (workerData);
/** @type {{ uid: string, href: string }[]} the plugins loaded, by their folder's address */
let plugins = [];
parentPort?.on('message', (/** @type {any} */ m) => {
  if (m?.type === 'plugins' && Array.isArray(m.plugins)) plugins = m.plugins.map((/** @type {{ uid: string, folder: string }} */ p) => ({ uid: p.uid, href: `${pathToFileURL(p.folder).href}/` }));
});

/** The plugin a script's address is in, or null. @param {string} url */
const pluginAt = (url) => plugins.find((p) => url.startsWith(p.href))?.uid ?? null;

/**
 * What the main thread ran for RECORD_MS: by plugin, each sample counted for the first plugin's code in its stack, and
 * the functions that took the most, themselves.
 */
async function record() {
  const session = new Session();
  session.connectToMainThread();
  try {
    await session.post('Profiler.enable');
    await session.post('Profiler.setSamplingInterval', { interval: 1000 });
    await session.post('Profiler.start');
    await new Promise((done) => setTimeout(done, RECORD_MS));
    const { profile } = /** @type {any} */ (await session.post('Profiler.stop'));
    /** @type {Map<number, any>} */
    const nodes = new Map(profile.nodes.map((/** @type {any} */ n) => [n.id, n]));
    /** @type {Map<number, number>} */
    const parent = new Map();
    for (const n of profile.nodes) for (const child of n.children ?? []) parent.set(child, n.id);
    /** @type {Map<string, number>} */
    const byPlugin = new Map();
    /** @type {Map<string, { name: string, url: string, line: number, ms: number }>} */
    const byFunction = new Map();
    /** @type {Map<string, { name: string, url: string, line: number, ms: number }>} the plugins' functions samples were in */
    const inPlugin = new Map();
    const add = (/** @type {typeof byFunction} */ to, /** @type {any} */ frame, /** @type {number} */ ms) => {
      const key = `${frame.functionName}\n${frame.url}\n${frame.lineNumber}`;
      const had = to.get(key) ?? { name: frame.functionName || '(anonymous)', url: frame.url, line: frame.lineNumber + 1, ms: 0 };
      had.ms += ms;
      to.set(key, had);
    };
    let total = 0;
    profile.samples.forEach((/** @type {number} */ id, /** @type {number} */ i) => {
      const ms = (profile.timeDeltas[i] ?? 0) / 1000;
      total += ms;
      const node = nodes.get(id);
      if (!node) return;
      const { functionName } = node.callFrame;
      if (functionName !== '(idle)' && functionName !== '(program)') add(byFunction, node.callFrame, ms);
      for (let at = /** @type {number | undefined} */ (id); at !== undefined; at = parent.get(at)) {
        const frame = nodes.get(at)?.callFrame;
        const uid = pluginAt(frame?.url ?? '');
        if (uid) { byPlugin.set(uid, (byPlugin.get(uid) ?? 0) + ms); add(inPlugin, frame, ms); break; }
      }
    });
    const [plugin, ms] = [...byPlugin].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
    const rounded = (/** @type {{ ms: number }} */ f) => ({ ...f, ms: Math.round(f.ms) });
    const top = [...byFunction.values()].sort((a, b) => b.ms - a.ms).slice(0, 5).map(rounded);
    const where = [...inPlugin.values()].filter((f) => pluginAt(f.url) === plugin).sort((a, b) => b.ms - a.ms)[0];
    return { plugin, share: total ? Math.round((ms / total) * 100) / 100 : 0, ...(where ? { where: rounded(where) } : {}), top };
  } finally {
    session.disconnect();
  }
}

let told = false;
let looking = false;
setInterval(() => {
  if (looking) return;
  const quiet = Date.now() - Number(Atomics.load(beat, 0));
  if (quiet < STUCK_MS) { told = false; return; }
  if (told) return;
  told = looking = true;
  record()
    .then((found) => fetch(`${studio}/api/plugin-host/stuck`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-openfilm-host': secret },
      body: JSON.stringify({ ms: Date.now() - Number(Atomics.load(beat, 0)), ...found }),
    }))
    .catch(() => { /* Studio is told the next time, if it is gone now */ })
    .finally(() => { looking = false; });
}, 1000);

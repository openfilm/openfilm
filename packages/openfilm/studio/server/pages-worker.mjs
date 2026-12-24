// @ts-check
/**
 * The projects' origin's thread (pages.mjs startPages): its server, listening on the port Studio gives
 * (`workerData.port`, 0 for any), saying it is up (`{ listening: port }`) or why not (`{ failed, code }`). Studio tells
 * it each token's folder (`{ token, root }`), each file its editor's browser does not decode (`{ undecoded }`) and the
 * page sources of the plugins on as they change (`{ sources }`, the first in `workerData.sources`); a token it was not
 * told of it asks Studio for (`{ find, token }`, answered `{ found, root }`).
 */
import { parentPort, workerData } from 'node:worker_threads';
import { listenLocal } from '../../src/listen-local.mjs';
import { recordProblem } from '../../src/problems.mjs';
import { projectsServer } from './pages.mjs';
import { markUndecoded } from './proxies.mjs';

const port = /** @type {import('node:worker_threads').MessagePort} */ (parentPort);
/** each token's folder, as Studio told it @type {Map<string, string>} */
const roots = new Map(workerData.roots ?? []);
/** the modules of the page sources there are now @type {string[]} */
let sources = workerData.sources ?? [];
/** tokens asked of Studio, by the ask @type {Map<number, (root: string | null) => void>} */
const asked = new Map();
let asks = 0;

port.on('message', (/** @type {any} */ m) => {
  if (m.forget) { roots.delete(m.forget); server.emit('forget', m.forget); }
  else if (m.token) roots.set(m.token, m.root);
  else if (m.undecoded) markUndecoded(m.undecoded);
  else if (m.sources) sources = m.sources;
  else if (m.found) { asked.get(m.found)?.(m.root ?? null); asked.delete(m.found); }
});

/* a request that fails ends only itself: the origin goes on serving the others (Studio's own thread logs the same) */
process.on('uncaughtException', (e) => {
  console.error('projects\' origin, uncaught:', e);
  recordProblem({ area: 'studio', step: 'projects origin uncaught', what: String(e?.message ?? e) });
});
process.on('unhandledRejection', (e) => {
  console.error('projects\' origin, unhandled rejection:', e);
  recordProblem({ area: 'studio', step: 'projects origin unhandled rejection', what: String(/** @type {any} */ (e)?.message ?? e) });
});

const server = projectsServer({
  editorOrigin: workerData.editorOrigin,
  sources: () => sources,
  rootOf: (token) => roots.get(token) ?? new Promise((done) => {
    const id = ++asks;
    asked.set(id, (root) => { if (root) roots.set(token, root); done(root); });
    port.postMessage({ find: id, token });
  }),
});
try {
  await listenLocal(server, workerData.port);
  port.postMessage({ listening: /** @type {import('node:net').AddressInfo} */ (server.address()).port });
} catch (e) {
  port.postMessage({ failed: String(/** @type {any} */ (e)?.message ?? e), code: /** @type {any} */ (e)?.code });
}

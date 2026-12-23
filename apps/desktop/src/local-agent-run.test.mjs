// The chat's side of a turn (chat/src/lib/local-agent-run.ts), with the app's bridge to its agents replaced.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const chat = fileURLToPath(new URL('../chat', import.meta.url));
const server = await createServer({
  configFile: false, root: chat, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': `${chat}/src` } },
});
after(() => server.close());

const store = new Map();
const bridge = {};
globalThis.window = {
  openfilmDesktop: { bridgeVersion: '1', localAgents: bridge, chat: { saveTurn: async () => {} } },
  addEventListener: () => {}, localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
};
const run = await server.ssrLoadModule('/src/lib/local-agent-run.ts');

/** An agent that opens a session at each start and answers at once; `got`: what it was sent. */
function agent(info = {}) {
  let tell = () => {};
  const got = [];
  const at = { starts: 0, got, tell: (event) => tell(event) };
  Object.assign(bridge, {
    onEvent: (fn) => { tell = fn; return () => {}; },
    start: async () => { at.starts += 1; return { ok: true, key: `k${at.starts}`, info: { sessionId: `new-${at.starts}`, resumed: false, configOptions: [], ...info } }; },
    prompt: async (key, text) => { got.push(text); return { ok: true, stopReason: 'end_turn' }; },
    ack: async () => {}, close: async () => {}, running: async () => [],
  });
  return at;
}
let serial = 0;
const send = (conversation, text, opts = {}) => {
  const id = `local:t${++serial}`;
  return run.runLocalAgentTurn({ projectId: 'p', conversation, agent: 'claude', cwd: '/p', text, turn: run.createLocalAgentTurn(id, 'claude'), ...opts });
};

test('a session opened for a message that never left is told of, and what was said so far, with the first that does', async () => {
  const at = agent();
  run.saveLocalAgentTurn('p', { id: 'local:before', sessionId: 'c1', status: 'ready', prompt: 'Never use red.' }, []);
  const told = [];
  const opts = { resume: 'lost', onSessionInfo: (info) => told.push(info.sessionId) };
  await send('c1', 'not sent', { ...opts, isStopped: () => true });
  assert.deepEqual([at.got, told], [[], []]);
  await send('c1', 'sent', opts);
  assert.equal(at.starts, 1, 'the session it opened is used');
  assert.match(at.got[0], /What was said earlier in this conversation:[\s\S]*Never use red\.[\s\S]*sent$/);
  assert.deepEqual(told, ['new-1']);
  await send('c1', 'and another', opts);
  assert.deepEqual([at.got[1], told], ['and another', ['new-1']], 'once');
});

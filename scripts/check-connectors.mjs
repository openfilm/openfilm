// Inventory the checkout, never the person's installed connectors, preferences or tokens.
// --live only initializes remote MCP servers and reads public OAuth metadata or the list of
// public tools. No registration, browser, tool calls, local programs or account access.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { discoveryRequest } from './connector-discovery.mjs';
const { inspectSignIn, byDocument, DOCUMENT_PORTS } = await import('../apps/desktop/src/connectors.mjs');
const { mcpClient, toolsOf } = await import('../packages/openfilm/src/connector-cli.mjs');

async function inventory() {
  process.env.OPENFILM_PLUGINS = fileURLToPath(new URL('../plugins/', import.meta.url));
  const home = mkdtempSync(join(tmpdir(), 'openfilm-check-'));
  try {
    process.env.OPENFILM_OFFICIAL_SKILLS = join(home, 'installed');
    const { listConnectors } = await import('../packages/openfilm/src/connector-list.mjs');
    const { pluginStates } = await import('../packages/openfilm/src/plugins.mjs');
    const commands = pluginStates(home).filter((p) => p.commandLine);
    return [...listConnectors({ home, mine: join(home, 'mine') }), ...commands];
  } finally { rmSync(home, { recursive: true, force: true }); }
}

const kind = (c) => c.commandLine ? 'cli' : c.local ? 'stdio' : c.here ? 'loopback' : c.asks ? 'key'
  : c.open ? 'public' : c.document ? 'oauth-document' : 'oauth';

async function check(c) {
  const signal = AbortSignal.timeout(25_000);
  let network;
  const state = {};
  const { status: http, info } = await inspectSignIn(c, signal, async (url, init) => {
    try { return await discoveryRequest(c, state, new Request(url, init), fetch); }
    catch (e) { network = e.cause?.code ?? e.name; throw e; }
  });
  const meta = info?.authorizationServerMetadata;
  if (c.asks && [401, 403].includes(http)) return { http, stage: 'key-required' };
  if (http === 200 && c.open) {
    const client = await mcpClient(c.url, signal, undefined, (url, init) => fetch(url, { ...init, redirect: 'manual', credentials: 'omit' }));
    const tools = await toolsOf(client);
    return { http, stage: tools.length ? 'public-tools' : 'review', tools: tools.length };
  }
  if (!c.asks && !c.open && [401, 403, 200].includes(http) && meta) {
    if (byDocument(meta) || (c.document && meta.client_id_metadata_document_supported)) {
      return { http, stage: 'oauth-document', registrationOffered: !!meta.registration_endpoint };
    }
    if (meta.registration_endpoint) return { http, stage: 'oauth-registration' };
  }
  return { http, stage: 'review', ...(network ? { network } : {}) };
}

// Distinguish the desktop's alternative registration path from a hard blocker.
export function callbackRoute(row, ports) {
  if (row.stage !== 'oauth-document') return undefined;
  if (Object.values(ports).includes('available')) return 'document';
  return row.registrationOffered ? 'registration-fallback' : 'blocked';
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { live: { type: 'boolean' }, json: { type: 'boolean' } } });
  const all = await inventory();
  const unknown = positionals.filter((id) => !all.some((c) => c.id === id));
  if (!all.length || unknown.length) throw new Error(`Check the connector IDs and checkout: ${unknown.join(', ')}`);
  const selected = all.filter((c) => !positionals.length || positionals.includes(c.id));
  const rows = selected.map((c) => ({ id: c.id, kind: kind(c), stage: 'inventory' }));
  const queue = selected.entries();
  async function worker() {
    for (const [index, c] of queue) {
      if (!values.live || !c.url || c.here) continue;
      const start = Date.now();
      let result;
      try { result = await check(c); }
      catch (e) { result = { stage: 'review', network: e.cause?.code ?? e.name }; }
      Object.assign(rows[index], result, { ms: Date.now() - start });
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  // Report the actual registered ports separately from the server's capabilities.
  const ports = {};
  if (rows.some((r) => r.stage === 'oauth-document')) {
    for (const port of DOCUMENT_PORTS) {
      ports[port] = await new Promise((done) => {
        const listener = createServer((socket) => socket.destroy());
        listener.once('error', (e) => done(e.code));
        listener.listen(port, '127.0.0.1', () => listener.close(() => done('available')));
      });
    }
  }
  for (const row of rows) {
    const route = callbackRoute(row, ports);
    if (route) row.callback = route;
  }
  const counts = Object.fromEntries(Object.entries(Object.groupBy(rows, (r) => r.stage)).map(([k, group]) => [k, group.length]));
  if (values.json) console.log(JSON.stringify({ checkedAt: new Date().toISOString(), counts, ports, rows }, null, 2));
  else { console.table(rows); console.log(counts, ports); }
  if (counts.review || rows.some(r => r.callback === 'blocked')) process.exitCode = 1;
}

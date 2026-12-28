// node scripts/fixtures/check-connector-signin.mjs --live [--json] [plugin ...]
// Exercise the desktop sign-in path up to, but excluding, browser handoff.
// Only the MCP initialize request and public discovery documents go online.
// Registration is a local stub. No browser, grant, real client or keychain.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { CLIENT_DOCUMENT, createConnectors, documentRedirects } from '../../apps/desktop/src/connectors.mjs';
import { discoveryRequest } from '../connector-discovery.mjs';

const simulated = 'openfilm-signin-fixture';
const loopback = s => /^http:\/\/127\.0\.0\.1:\d{1,5}\/callback$/.test(s) && Number(new URL(s).port) > 0;
const deny = () => { throw new Error('Blocked by the pre-login check'); };

export function preLogin(def, state, send) {
  return async (input, init = {}) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (req.method === 'POST') {
      const body = await req.clone().json();
      if (body.client_name === 'OpenFilm' && body.redirect_uris?.length === 1 && loopback(body.redirect_uris[0])) {
        if (url.protocol !== 'https:' || url.href !== state.registration) {
          state.unadvertised = true;
          deny();
        }
        state.registered = body.redirect_uris[0];
        return Response.json({ ...body, client_id: simulated }, { status: 201 });
      }
    }
    return discoveryRequest(def, state, req, send);
  };
}

export function validateHandoff(value, state) {
  const page = new URL(value);
  const params = page.searchParams;
  const callback = params.get('redirect_uri');
  const id = params.get('client_id');
  if (page.protocol !== 'https:' || page.username || page.password || !loopback(callback) ||
      !state.authorization || page.origin + page.pathname !== state.authorization ||
      params.get('response_type') !== 'code' || !params.get('state') || !params.get('code_challenge') ||
      params.get('code_challenge_method') !== 'S256') return 'invalid-handoff';
  if (id === CLIENT_DOCUMENT && documentRedirects().includes(callback)) return 'document';
  return id === simulated && callback === state.registered ? 'simulated-registration' : 'invalid-client';
}

async function probe(def, home) {
  const start = Date.now();
  const state = {};
  const host = createConnectors({
    dataDir: join(home, def.id), defs: () => [def], env: () => ({}), seal: deny, unseal: deny,
    fetch: preLogin(def, state, fetch),
    openExternal(value) {
      state.handoff = validateHandoff(value, state);
      host.cancel(def.id);
    },
  });
  const timer = setTimeout(() => host.cancel(def.id), 35_000);
  try {
    const result = await host.connect(def.id);
    const [after] = await host.states();
    let stage = state.handoff;
    if (after.connected || after.signingIn || result.ok || (stage && !result.cancelled)) stage = 'unexpected-state';
    else if (!state.http) stage = 'network';
    else if (![200, 401, 403].includes(state.http)) stage = 'http-unavailable';
    else if (state.unadvertised && !stage) stage = 'unadvertised-registration';
    if (!stage) {
      if (/sign-in ports/.test(result.error)) stage = 'ports-unavailable';
      else if (result.cancelled) stage = 'network';
      else stage = 'review';
    }
    return { id: def.id, http: state.http, stage, cancelled: result.cancelled === true,
      ...(state.blocked ? { blocked: true } : {}), resets: state.resets ?? 0, ms: Date.now() - start };
  } finally {
    clearTimeout(timer);
    await host.close();
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    live: { type: 'boolean' }, json: { type: 'boolean' },
  } });
  if (!values.live) throw new Error('Pass --live to contact public MCP endpoints');
  const home = mkdtempSync(join(tmpdir(), 'openfilm-signin-'));
  try {
    process.env.OPENFILM_PLUGINS = resolve(import.meta.dirname, '../../plugins');
    process.env.OPENFILM_OFFICIAL_SKILLS = join(home, 'installed');
    const { listConnectors } = await import('../../packages/openfilm/src/connector-list.mjs');
    const defs = listConnectors({ home, mine: join(home, 'mine') }).filter(d =>
      d.url && !d.here && !d.local && !d.asks && !d.open && (!positionals.length || positionals.includes(d.id)));
    if (!defs.length || positionals.some(id => !defs.some(d => d.id === id))) throw new Error('Unknown OAuth connector');
    const rows = [];
    const queue = defs.entries();
    async function worker() {
      for (const [i, def] of queue) rows[i] = await probe(def, home);
    }
    await Promise.all(Array.from({ length: 3 }, worker));
    const counts = Object.fromEntries(Object.entries(Object.groupBy(rows, r => r.stage)).map(([k, rs]) => [k, rs.length]));
    if (values.json) console.log(JSON.stringify({ checkedAt: new Date().toISOString(), counts, rows }, null, 2));
    else { console.table(rows); console.log(counts); }
    if (rows.some(r => !['document', 'simulated-registration'].includes(r.stage))) process.exitCode = 1;
  } finally { rmSync(home, { recursive: true, force: true }); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();

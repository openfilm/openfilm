// Run from an OpenFilm session with CapCut connected. Queries the public catalog only.
// The session provides the OpenFilm proxy. Never read the desktop's saved credentials.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runConnectorCommand, sessionConnectors } from '../packages/openfilm/src/connector-cli.mjs';

const { values } = parseArgs({ options: { report: { type: 'string' } } });
const id = 'capcut';
const servers = sessionConnectors().filter(s => s.plugin === id);
assert.equal(servers.length, 1, 'Connect CapCut and add it to this OpenFilm session first.');
const endpoint = new URL(servers[0].url);
assert.ok(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1', 'Expected the OpenFilm desktop proxy.');

async function cli(args) {
  const output = [];
  const before = performance.now();
  const code = await runConnectorCommand([id, ...args], 'openfilm', { out: text => output.push(text) });
  return { code, body: output.join('\n'), ms: Math.round(performance.now() - before) };
}

const command = 'search_capcut_material';
const catalog = await cli([]);
assert.ok(catalog.code === 0 && catalog.body.includes(command), 'Catalog search unavailable');
const invalid = await cli([command, '--json', '{']);
assert.equal(invalid.code, 2, 'Malformed input should fail before contacting the service.');
const rows = [];
for (const [type, prompt] of [['font', 'Travel'], ['transition', 'Dissolve'], ['filter', 'Warm'], ['video_effect', 'Glitch']]) {
  const { code, body, ms } = await cli([command, '--json', JSON.stringify({ type, prompt, top_n: 3 })]);
  if (code !== 0) {
    const reason = /connect your capcut account|unauthorized/i.test(body) ? 'Sign in to CapCut and retry' : 'Search failed';
    throw Error(reason + ' (' + type + ', exit ' + code + ')');
  }
  let items;
  try { items = JSON.parse(body).items; } catch { throw Error('Expected a JSON result for ' + type); }
  assert.ok(Array.isArray(items) && items.length > 0 && items.length <= 3, 'Unexpected result count for ' + type);
  assert.ok(items.every(item => item?.title && item.resource_id && item.stdraft_uri), 'Incomplete material record for ' + type);
  rows.push({ type, count: items.length, ms });
}
const summary = JSON.stringify({ passed: true, invalidJsonExit: invalid.code, rows }, null, 2);
if (values.report) writeFileSync(values.report, summary + '\n', { flag: 'wx' });
console.log(summary);

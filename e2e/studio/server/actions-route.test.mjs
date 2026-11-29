import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { agentKeyOf } from '../../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

test('a page or another plugin lists a project\'s actions and runs one, apart in its folder; only the person says yes for them', { timeout: 60_000 }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-route-')));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'home'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_NO_STATS: '1' };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = (path, { method = 'GET', body, key = studio.key } = {}) => fetch(studio.origin + path, {
    method, headers: { 'x-studio-key': key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const project = (await (await api('/api/projects', { method: 'POST', body: { path: join(root, 'film') } })).json()).project;
  mkdirSync(join(project.path, 'assets'), { recursive: true });
  writeFileSync(join(project.path, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"/>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  const listed = (await (await api(`/api/actions?project=${project.id}`)).json()).actions;
  assert.deepEqual(listed.map((a) => a.id), ['film.look', 'film.render', 'cut.add', 'media.get', 'canvas.read', 'canvas.apply', 'canvas.add']);
  assert.deepEqual(listed.find((a) => a.id === 'cut.add').input.required, ['files']);
  /* run as an agent's tool or a command runs it: its files named from the project's folder */
  const run = await (await api(`/api/actions/cut/add?project=${project.id}`, { method: 'POST', body: { input: { files: ['assets/card.svg'] } } })).json();
  assert.deepEqual([run.ok, run.lines], [true, ['film.html#card  assets/card.svg, 4 s from 0 s on track 1']]);
  assert.match(readFileSync(join(project.path, 'film.html'), 'utf8'), /assets\/card\.svg/);
  const wrong = await (await api(`/api/actions/cut/add?project=${project.id}`, { method: 'POST', body: { input: {} } })).json();
  assert.deepEqual([wrong.ok, wrong.usage], [false, true]);
  assert.equal((await api(`/api/actions/cut/nope?project=${project.id}`, { method: 'POST', body: {} })).status, 404);
  assert.equal((await api('/api/actions?project=nope')).status, 404);
  /* an agent never says yes for the person */
  const asAgent = await api(`/api/actions/cut/add?project=${project.id}`, { method: 'POST', body: { input: { files: ['assets/card.svg'] }, confirmed: true }, key: agentKeyOf(studio.key) });
  assert.equal(asAgent.status, 403);
});

test('an agent in the desktop app has the plugins\' actions as its tools: Studio serves them over MCP at the door the person\'s app gives it', { timeout: 60_000 }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-mcp-')));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'home'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_NO_STATS: '1' };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const agent = agentKeyOf(studio.key);
  const project = (await (await fetch(`${studio.origin}/api/projects`, { method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify({ path: join(root, 'film') }) })).json()).project;
  mkdirSync(join(project.path, 'assets'), { recursive: true });
  writeFileSync(join(project.path, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"/>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  /* the door: the person's to give (the desktop app asks with the person's key), with the agents' key in it */
  const doorAt = `${studio.origin}/api/mcp/door?project=${project.id}`;
  assert.equal((await fetch(doorAt, { headers: { 'x-studio-key': agent } })).status, 403);
  const door = await (await fetch(doorAt, { headers: { 'x-studio-key': studio.key } })).json();
  assert.deepEqual(door.headers, { 'x-studio-key': agent });
  const call = async (/** @type {unknown} */ message) => {
    const res = await fetch(door.url, { method: 'POST', headers: { ...door.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(message) });
    return { status: res.status, body: res.status === 200 ? await res.json() : null };
  };
  const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  assert.equal(init.body.result.serverInfo.name, 'openfilm');
  assert.equal((await call({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const tools = (await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).body.result.tools.map((tool) => tool.name);
  assert.ok(tools.includes('cut_add') && tools.includes('film_look'), tools.join(', '));
  const added = (await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cut_add', arguments: { files: ['assets/card.svg'] } } })).body.result;
  assert.equal(added.isError, false);
  assert.match(added.content[0].text, /film\.html#card/);
  assert.match(readFileSync(join(project.path, 'film.html'), 'utf8'), /assets\/card\.svg/);
  /* no stream of its own; no project, no door */
  assert.equal((await fetch(door.url, { headers: door.headers })).status, 405);
  assert.equal((await fetch(`${studio.origin}/api/mcp?project=nope`, { method: 'POST', headers: { ...door.headers, 'content-type': 'application/json' }, body: '{}' })).status, 404);
});

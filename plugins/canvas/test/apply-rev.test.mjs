// Optimistic concurrency for an agent's canvas writes: a read says the board's rev, and steps taken on it name
// the rev they were worked out from (base). A board changed since is not written over: the write fails and says
// how it is now, so the agent redoes its steps on the new board instead of silently overwriting the person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const cliBin = join(repo, 'packages/openfilm/bin/openfilm.mjs');

const { agentCanvasRoute, canvasRoute, readCanvas, readCanvasRev, writeCanvas } = await import('../boards.mjs');
const { actionTable, runAction } = await import('../../../packages/openfilm/src/actions.mjs');

/** @param {Function} route @param {string} method @param {unknown} body @param {unknown[]} rest */
async function callRoute(route, method, body, ...rest) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { res.status = s; }, end(/** @type {string} */ b) { res.body = b; } };
  await route(req, res, ...rest);
  return JSON.parse(res.body);
}

test('agent route: read reports rev; apply requires base and refuses a board changed since, without writing or notifying', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-canvas-rev-unit-'));
  const told = /** @type {string[]} */ ([]);
  const agent = (body) => callRoute(agentCanvasRoute, 'POST', { folder: root, ...body }, (/** @type {string} */ r, /** @type {string} */ b) => told.push(`${r}:${b}`));
  const personPut = (body) => callRoute(canvasRoute, 'PUT', body, root, 'canvas');
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, { nodes: [{ id: 'n1', x: 0, y: 0, text: 'first' }], edges: [] });

    const read = await agent({});
    assert.equal(read.ok, true);
    assert.equal(typeof read.rev, 'string', 'read says the board revision');
    assert.match(read.rev, /^[0-9a-f]{16}$/);

    /* agent reads, then the person changes the node before the agent's steps arrive */
    const human = await personPut({ nodes: [{ id: 'n1', x: 0, y: 0, text: 'person changed this' }], edges: [], base: read.rev });
    assert.notEqual(human.rev, read.rev);
    const beforeTold = told.length;

    const stale = await agent({ base: read.rev, ops: [{ op: 'set', id: 'n1', text: 'agent blind overwrite' }] });
    assert.equal(stale.ok, false, 'a write over an older revision is refused');
    assert.equal(stale.stale, true, 'conflict is marked stale');
    assert.equal(stale.base, read.rev);
    assert.equal(stale.rev, human.rev, 'conflict says the revision there now');
    assert.equal(stale.canvas?.nodes?.[0]?.text, 'person changed this', 'conflict carries the board as it is');
    assert.equal((await readCanvas(root)).nodes[0].text, 'person changed this', 'nothing written over the person');
    assert.equal(told.length, beforeTold, 'a refused write does not tell pages it changed the board');

    /* a brand-new board before its first write has rev '' (revOf of no file): base "" is valid and matches it */
    const freshRoot = mkdtempSync(join(tmpdir(), 'of-canvas-rev-fresh-'));
    try {
      writeFileSync(join(freshRoot, 'film.html'), '<!doctype html>');
      const freshRead = await callRoute(agentCanvasRoute, 'POST', { folder: freshRoot }, () => {});
      assert.equal(freshRead.rev, '');
      const firstWrite = await callRoute(agentCanvasRoute, 'POST', { folder: freshRoot, base: freshRead.rev, ops: [{ op: 'add', kind: 'note', id: 'first', text: 'new board' }] }, () => {});
      assert.equal(firstWrite.ok, true, 'base "" writes onto a board still unwritten');
      assert.notEqual(firstWrite.rev, '');
    } finally {
      rmSync(freshRoot, { recursive: true, force: true });
    }

    const noBase = await agent({ ops: [{ op: 'set', id: 'n1', text: 'unbased write' }] });
    assert.equal(noBase.ok, false, 'steps without base are refused');
    assert.equal((await readCanvas(root)).nodes[0].text, 'person changed this');

    /* recovery: the agent reads the conflict board, drops what it would fight over, and re-applies on the new rev */
    const retried = await agent({ base: stale.rev, ops: [{ op: 'add', kind: 'note', id: 'n2', text: 'agent addition' }] });
    assert.equal(retried.ok, true, retried.text);
    assert.equal(typeof retried.rev, 'string');
    assert.notEqual(retried.rev, stale.rev);
    const texts = (await readCanvas(root)).nodes.map((n) => [n.id, n.text]);
    assert.deepEqual(texts, [['n1', 'person changed this'], ['n2', 'agent addition']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLI openfilm canvas / apply / add end to end: read gives rev, stale or unbased apply fails, fresh base applies', { timeout: 60_000 }, async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-canvas-rev-e2e-'));
  const envNames = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_SKILLS', 'OPENFILM_NO_UPDATE_CHECK'];
  const envSaved = new Map(envNames.map((k) => [k, process.env[k]]));
  const film = join(scratch, 'film');
  mkdirSync(join(film, '.openfilm'), { recursive: true });
  writeFileSync(join(film, 'film.html'), '<!doctype html><html><head></head><body></body></html>\n');
  await writeCanvas(film, {
    nodes: [{ id: 'n1', x: 0, y: 0, text: 'opening words' }, { id: 'keep', x: 500, y: 0, text: 'untouched' }],
    edges: [],
  });

  /* a tiny Studio stand-in over real HTTP that runs the canvas plugin's real routes: /api/health, /agent and the page's board GET/PUT */
  const told = /** @type {string[]} */ ([]);
  let servedRequests = 0;
  const server = createServer(async (req, res) => {
    servedRequests++;
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/api/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ product: 'openfilm-studio', version: '0.5.8' })); }
      if (url.pathname === '/api/plugins/canvas/agent') return void await agentCanvasRoute(req, res, (/** @type {string} */ r, /** @type {string} */ b) => told.push(`${r}:${b}`));
      if (url.pathname === '/boards/main') return void await canvasRoute(req, res, film, 'canvas');
      res.writeHead(404); res.end('{}');
    } catch (error) {
      t.diagnostic(error instanceof Error ? error.message : 'Unexpected canvas fixture error');
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Canvas test server failed' }));
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;

  const home = join(scratch, 'home');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'run.json'), JSON.stringify({ pid: process.pid, origin, pagesOrigin: origin, key: 'test-studio-key' }));
  /* runAction's child inherits process.env: point it at this scratch home too so nothing calls default ~/.openfilm or spawns a Studio */
  Object.assign(process.env, { OPENFILM_HOME: home, OPENFILM_SHARED_HOME: join(scratch, 'shared'), OPENFILM_LIBRARY: join(scratch, 'library'), OPENFILM_SKILLS: join(scratch, 'Skills'), OPENFILM_NO_UPDATE_CHECK: '1' });
  t.after(async () => {
    for (const [k, v] of envSaved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await new Promise((done) => server.close(done));
    rmSync(scratch, { recursive: true, force: true });
  });
  const env = {
    ...process.env,
    OPENFILM_HOME: home,
    OPENFILM_SHARED_HOME: join(scratch, 'shared'),
    OPENFILM_LIBRARY: join(scratch, 'library'),
    OPENFILM_SKILLS: join(scratch, 'Skills'),
    OPENFILM_NO_UPDATE_CHECK: '1',
  };
  delete env.OPENFILM_AGENT;

  /** @param {string[]} args */
  const cli = async (args) => {
    try {
      const r = await execFileAsync(process.execPath, [cliBin, ...args], { cwd: film, env, encoding: 'utf8', timeout: 30_000 });
      return { code: 0, stdout: r.stdout, stderr: r.stderr };
    } catch (e) {
      return { code: typeof e.code === 'number' ? e.code : 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  };

  /* 1. the agent reads the board: JSON line 2 carries rev */
  const firstRead = await cli(['canvas']);
  assert.equal(firstRead.code, 0, firstRead.stderr);
  const boardJson = JSON.parse(firstRead.stdout.trim().split('\n').slice(1).join('\n'));
  assert.equal(typeof boardJson.rev, 'string', 'openfilm canvas JSON has rev');
  assert.match(boardJson.rev, /^[0-9a-f]{16}$/);

  /* 2. the person changes n1 (same PUT with base as the page's save) */
  const personPut = await fetch(`${origin}/boards/main`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nodes: boardJson.nodes.map((n) => (n.id === 'n1' ? { ...n, text: 'person edit' } : n)), edges: boardJson.edges, base: boardJson.rev }),
  }).then((r) => r.json());
  assert.ok(personPut.rev && personPut.rev !== boardJson.rev && !personPut.stale, 'person edit saved');

  /* 3. a blind apply based on the earlier read is refused (exit non-zero, nothing overwritten) */
  const blind = await cli(['canvas', 'apply', JSON.stringify([{ op: 'set', id: 'n1', text: 'agent blind set' }])]);
  assert.notEqual(blind.code, 0, 'apply without base must not silently succeed');
  assert.equal((await readCanvas(film)).nodes.find((n) => n.id === 'n1')?.text, 'person edit');

  /* 4. apply naming the stale base: exit 1 (conflict, not usage 2), says stale and both revisions, nothing written */
  const conflict = await cli(['canvas', 'apply', JSON.stringify([{ op: 'set', id: 'n1', text: 'agent stale set' }]), '--base', boardJson.rev]);
  assert.equal(conflict.code, 1, `stale conflict exits 1; stdout=${conflict.stdout} stderr=${conflict.stderr}`);
  assert.match(conflict.stdout, /"stale":true/);
  assert.ok(conflict.stdout.includes(boardJson.rev) && conflict.stdout.includes(personPut.rev), 'says base and current rev');
  assert.equal((await readCanvas(film)).nodes.find((n) => n.id === 'n1')?.text, 'person edit');

  /* 5. structured data from the action itself (the same answer /api/actions returns) */
  const table = await actionTable({ home, project: film });
  const applyAction = table.find((a) => a.id === 'canvas.apply');
  assert.ok(applyAction);
  const apiAnswer = await runAction(applyAction, { steps: [{ op: 'set', id: 'n1', text: 'via action' }], base: boardJson.rev }, { project: film, cwd: film, say: () => {} });
  assert.equal(apiAnswer.ok, false);
  assert.equal(apiAnswer.usage ?? false, false, 'conflict is not a usage error');
  assert.equal(apiAnswer.data?.stale, true, 'action answer carries structured stale data');
  assert.equal(apiAnswer.data?.rev, personPut.rev);

  /* 6. agent redoes on the fresh rev: its change lands, the person's edit stays */
  const okApply = await cli(['canvas', 'apply', JSON.stringify([{ op: 'set', id: 'keep', text: 'agent kept edit' }]), '--base', personPut.rev]);
  assert.equal(okApply.code, 0, `fresh apply failed: ${okApply.stdout} ${okApply.stderr}`);
  const finalNodes = (await readCanvas(film)).nodes;
  assert.equal(finalNodes.find((n) => n.id === 'n1')?.text, 'person edit');
  assert.equal(finalNodes.find((n) => n.id === 'keep')?.text, 'agent kept edit');

  /* 7. openfilm canvas add still works (guarded by the rev it just read) */
  writeFileSync(join(film, 'ref.txt'), 'ref');
  const added = await cli(['canvas', 'add', 'ref.txt']);
  assert.equal(added.code, 0, `canvas add failed: ${added.stdout} ${added.stderr}`);
  assert.ok((await readCanvas(film)).nodes.some((n) => n.path === 'ref.txt'));
  assert.equal((await readCanvasRev(film)).rev === '', false);
  assert.ok(servedRequests > 0, 'CLI requests were answered by this test server, not a spawned external Studio');
});

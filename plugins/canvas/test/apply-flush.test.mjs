// Before an agent's steps write the board, open pages that show it flush what the person has not yet saved
// (the 600 ms debounce window), and the agent's write is checked against the board after that flush. No page's
// late debounce or merge then silently overwrites a write the agent was told succeeded, nor the reverse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { agentCanvasRoute, BOARDS_DIR, canvasRoute, readCanvas, writeCanvas } from '../boards.mjs';
import { mergeBoard } from '../board-merge.mjs';

const { requestBoardFlush, boardPageSeen, noteBoardFlushAck } = await import('../boards.mjs');

/** @param {Function} route @param {string} method @param {unknown} body @param {unknown[]} rest */
async function callRoute(route, method, body, ...rest) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { res.status = s; }, end(/** @type {string} */ b) { res.body = b; } };
  await route(req, res, ...rest);
  return JSON.parse(res.body);
}

const keyOf = (doc) => JSON.stringify({ nodes: doc.nodes, edges: doc.edges });
const docOf = (r) => ({ nodes: r.nodes, edges: r.edges });

test('an edit still inside the 600ms debounce on an open page cannot silently lose an agent write that returned ok', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-flush-e2e-'));
  writeFileSync(join(root, 'film.html'), '<!doctype html>');
  await writeCanvas(root, { nodes: [{ id: 'n1', x: 0, y: 0, text: '原始文字' }, { id: 'keep', x: 400, y: 0, text: '保持不动' }], edges: [] });

  const VIEWER = 'page-viewer-1';
  boardPageSeen(root, 'main', VIEWER);

  /* the page's local state, mirroring CanvasView's uiDoc / base.current / saved.current */
  const initial = docOf(await callRoute(canvasRoute, 'GET', undefined, root, 'canvas'));
  let uiDoc = structuredClone(initial);
  let base = { doc: structuredClone(initial), rev: (await callRoute(canvasRoute, 'GET', undefined, root, 'canvas')).rev };
  let savedKey = keyOf(base.doc);
  let inFlight = Promise.resolve();
  /** @type {Promise<unknown>[]} */ const pageJobs = [];

  // page's save over base.rev, three-way merging like putBoard does
  const pageSave = () => {
    const next = inFlight.then(async () => {
      let mine = uiDoc;
      for (let i = 0; i < 5; i++) {
        const r = await callRoute(canvasRoute, 'PUT', { ...mine, base: base.rev }, root, 'canvas');
        if (!r.stale) { base = { doc: docOf(r), rev: r.rev }; savedKey = keyOf(mine); return; }
        const theirs = docOf(r.canvas);
        mine = JSON.parse(mergeBoard(JSON.stringify(base.doc), JSON.stringify(mine), JSON.stringify(theirs)).text);
        base = { doc: theirs, rev: r.rev };
        uiDoc = mine;
        savedKey = keyOf(mine);
      }
    });
    inFlight = next.catch(() => {});
    return next;
  };

  const fakeEmit = (_folder, data) => {
    const flush = data?.canvasFlush;
    if (flush && flush.board === 'main') {
      const job = pageSave().then(
        () => noteBoardFlushAck(root, flush.token, 'main', VIEWER, true),
        (e) => noteBoardFlushAck(root, flush.token, 'main', VIEWER, false, String(e)),
      );
      pageJobs.push(job);
    }
  };
  const onAgentChanged = () => {
    /* CanvasView readAgain('agent'): read current board, merge local unsaved with it, show, debounce saves the merge */
    pageJobs.push((async () => {
      const raw = await callRoute(canvasRoute, 'GET', undefined, root, 'canvas');
      const theirs = docOf(raw);
      const had = base;
      base = { doc: theirs, rev: raw.rev };
      savedKey = keyOf(theirs);
      const merged = JSON.parse(mergeBoard(JSON.stringify(had.doc), JSON.stringify(uiDoc), JSON.stringify(theirs)).text);
      uiDoc = merged;
      if (keyOf(merged) !== keyOf(theirs)) await pageSave();
    })());
  };

  const agent = (body) => callRoute(agentCanvasRoute, 'POST', { folder: root, ...body }, onAgentChanged, {
    flush: (r, b) => requestBoardFlush(r, b, fakeEmit, 600),
  });

  try {
    /* agent read at R0; person then types into n1 and it is still inside the 600 ms debounce (nothing PUT yet) */
    const r0 = await agent({});
    assert.equal(typeof r0.rev, 'string');
    uiDoc = { ...uiDoc, nodes: uiDoc.nodes.map((n) => (n.id === 'n1' ? { ...n, text: '人刚敲下还没落盘的话' } : n)) };
    assert.equal((await readCanvas(root)).nodes.find((n) => n.id === 'n1').text, '原始文字', 'not saved to disk yet');

    /* agent writes over what it read; afterwards the still-open page settles its debounce / merge */
    const first = await agent({ base: r0.rev, ops: [{ op: 'set', id: 'n1', text: 'agent 对 n1 的改写' }] });
    await Promise.all([...pageJobs]);
    const afterFirst = (await readCanvas(root)).nodes.find((n) => n.id === 'n1').text;
    assert.equal(first.ok, false, `agent write must be refused with conflict rather than silently lost (disk after page settle: ${afterFirst})`);
    assert.equal(first.stale, true);
    assert.equal(afterFirst, '人刚敲下还没落盘的话', 'human edit survived on disk');

    /* conflict path: the page's unsaved edit landed first, agent re-reads and takes fresh-base steps */
    const fresh = await agent({});
    assert.equal(fresh.rev, first.rev, 're-read rev is the flushed current rev');
    const retry = await agent({ base: fresh.rev, ops: [{ op: 'add', kind: 'note', id: 'agentN', text: 'agent 基于新 rev 写入成功' }] });
    assert.equal(retry.ok, true, retry.text);
    await Promise.all([...pageJobs]);
    const final = await readCanvas(root);
    assert.equal(final.nodes.find((n) => n.id === 'n1').text, '人刚敲下还没落盘的话', 'person edit survives on disk');
    assert.ok(final.nodes.some((n) => n.id === 'agentN' && n.text === 'agent 基于新 rev 写入成功'), 'agent retry write survives on disk and page merge');
  } finally {
    boardPageSeen(root, 'main', VIEWER, true);
    rmSync(root, { recursive: true, force: true });
  }
});

test('flush coordinator: no open pages is immediate; multiple pages all ack; non-member acks ignored; bounded timeout and page failure refuse write', async () => {
  const root = '/tmp/of-flush-coordinator-test-' + process.pid;

  // 0. leave on a never-registered board creates no entry at all
  boardPageSeen(root, 'neverBoard', 'ghost', true);
  let neverEmitted = 0;
  assert.deepEqual(await requestBoardFlush(root, 'neverBoard', () => { neverEmitted++; }, 200), { ok: true });
  assert.equal(neverEmitted, 0, 'leave on unknown board did not create a viewer entry');

  // 1. no open page: emit not even called, returns fast
  let emitted = 0;
  const t0 = Date.now();
  const empty = await requestBoardFlush(root, 'main', () => { emitted++; }, 500);
  assert.deepEqual(empty, { ok: true });
  assert.equal(emitted, 0, 'nothing broadcast when no page has the board open');
  assert.ok(Date.now() - t0 < 100, 'no open page adds no delay');

  // 2. two pages on board A, one on board B; all on A must ack, B's ack is ignored (also must NOT pull B into A's wait)
  boardPageSeen(root, 'main', 'p1');
  boardPageSeen(root, 'main', 'p2');
  boardPageSeen(root, 'otherBoard', 'pB');
  const tokens = [];
  const p2 = requestBoardFlush(root, 'main', (_f, data) => tokens.push(data.canvasFlush), 1000);
  assert.equal(tokens.length, 1, 'flush broadcast sent');
  const token = tokens[0].token;
  /* pB is on otherBoard; at 028f1a0c the real client acked with flush.board ('main') and server overwrote pB's board to 'main' */
  assert.equal(noteBoardFlushAck(root, token, 'main', 'pB', true), false, 'non-member pB ack is not part of main wait (ack board = flush.board as client sent)');
  assert.equal(noteBoardFlushAck(root, token, 'main', 'p1', true), true);
  let settled2 = null;
  void p2.then((v) => { settled2 = v; });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(settled2, null, 'waits for every page on the board, not just the first ack');
  assert.equal(noteBoardFlushAck(root, token, 'main', 'p2', true), true);
  assert.deepEqual(await p2, { ok: true });
  // multi-board regression: after pB acked main's flush, a flush on otherBoard must still include pB
  let bEmit = 0, bToken = '';
  const bFlush = requestBoardFlush(root, 'otherBoard', (_f, d) => { bEmit++; bToken = d.canvasFlush.token; }, 80);
  assert.equal(bEmit, 1, 'pB registered on otherBoard is still asked to flush otherBoard after acking a main flush');
  noteBoardFlushAck(root, bToken, 'otherBoard', 'pB', true);
  assert.deepEqual(await bFlush, { ok: true });
  // unknown-token ack returns false and neither disturbs another board's mapping nor any active wait
  assert.equal(noteBoardFlushAck(root, 'no-such-token', 'main', 'pB', true), false);

  // 3. page reports save failure: refused immediately
  const gotToken = [];
  const failing = requestBoardFlush(root, 'main', (_f, d) => gotToken.push(d.canvasFlush.token), 1000);
  noteBoardFlushAck(root, gotToken[0], 'main', 'p1', false, 'disk full');
  const failRes = await failing;
  assert.equal(failRes.ok, false);
  assert.match(failRes.text, /disk full/);

  // 4. agent route refuses cleanly on failed/timed-out flush: nothing written, changed not called, non-usage failure
  const folder = mkdtempSync(join(tmpdir(), 'of-flush-refuse-'));
  writeFileSync(join(folder, 'film.html'), '<!doctype html>');
  await writeCanvas(folder, { nodes: [{ id: 'a', x: 0, y: 0, text: 'before' }], edges: [] });
  let notified = 0;
  const refused = await callRoute(agentCanvasRoute, 'POST', { folder, base: (await readCanvasRevText(folder)), ops: [{ op: 'set', id: 'a', text: 'after' }] }, () => { notified++; }, {
    flush: async () => ({ ok: false, text: 'page did not finish saving in time' }),
  });
  assert.equal(refused.ok, false);
  assert.notEqual(refused.code, 2, 'busy/flush failure is a runtime failure (CLI exit 1), not usage exit 2');
  assert.equal(refused.text, 'page did not finish saving in time');
  assert.equal(notified, 0, 'no changed broadcast on refused write');
  assert.equal((await readCanvas(folder)).nodes[0].text, 'before');
  rmSync(folder, { recursive: true, force: true });

  // 5. hung page times out within bound (never blocks forever); live late ack is ignored for the old wait but re-registers page
  boardPageSeen(root, 'hangBoard', 'hung1');
  const tH = Date.now();
  const gotT = [];
  const hung = await requestBoardFlush(root, 'hangBoard', (_f, d) => gotT.push(d.canvasFlush.token), 120);
  assert.equal(hung.ok, false);
  assert.ok(Date.now() - tH < 800, 'timeout bounded');
  assert.equal(noteBoardFlushAck(root, gotT[0], 'hangBoard', 'hung1', true), false, 'late ack after timeout is a no-op for old wait');
  let reflushEmitted = 0;
  void requestBoardFlush(root, 'hangBoard', () => { reflushEmitted++; }, 200).catch(() => {});
  assert.equal(reflushEmitted, 1, 'page that eventually answered is immediately back in registry (no 5s blind window)');

  boardPageSeen(root, 'main', 'p1', true);
  boardPageSeen(root, 'main', 'p2', true);
  boardPageSeen(root, 'otherBoard', 'pB', true);
  boardPageSeen(root, 'hangBoard', 'hung1', true);
  // clean up re-registered pB from ack test
  boardPageSeen(root, 'otherBoard', 'pB', true);
});

test('two concurrent flushes are both answered through one page save queue, and a timed-out dead viewer is pruned so retry is immediate', async () => {
  const root = '/tmp/of-flush-concurrent-' + process.pid + '-' + Date.now();
  boardPageSeen(root, 'main', 'pv1');
  let dirty = true, puts = 0, chain = Promise.resolve();
  const pageEmit = (_f, d) => {
    const token = d.canvasFlush.token;
    chain = chain.then(async () => { if (dirty) { puts++; await new Promise((r) => setTimeout(r, 10)); dirty = false; } });
    void chain.then(() => noteBoardFlushAck(root, token, 'main', 'pv1', true));
  };
  const [a, b] = await Promise.all([requestBoardFlush(root, 'main', pageEmit, 1000), requestBoardFlush(root, 'main', pageEmit, 1000)]);
  assert.deepEqual(a, { ok: true });
  assert.deepEqual(b, { ok: true });
  assert.equal(puts, 1, 'both concurrent flushes answered, page wrote once');

  boardPageSeen(root, 'deadBoard', 'dead1');
  const dead = await requestBoardFlush(root, 'deadBoard', () => {}, 60);
  assert.equal(dead.ok, false);
  let emittedAgain = 0;
  const after = await requestBoardFlush(root, 'deadBoard', () => { emittedAgain++; }, 500);
  assert.deepEqual(after, { ok: true });
  assert.equal(emittedAgain, 0, 'dead viewer removed after timeout so retry is instant');
  boardPageSeen(root, 'main', 'pv1', true);
});

async function readCanvasRevText(folder) {
  const r = await callRoute(canvasRoute, 'GET', undefined, folder, 'canvas');
  return r.rev;
}

test('a copy cannot accept the original revision or take over a write while the original flushes', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-flush-switch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'film.html'), '<!doctype html>');
  await writeCanvas(root, { nodes: [{ id: 'n', x: 0, y: 0, text: 'before' }], edges: [] });
  const copy = await callRoute(canvasRoute, 'POST', { from: 'main' }, root, 'canvases');
  const agent = (body, flush) => callRoute(agentCanvasRoute, 'POST', { folder: root, ...body }, () => {}, { flush });
  const original = await agent({});
  const change = { base: original.rev, ops: [{ op: 'set', id: 'n', text: 'after' }] };
  const result = await agent(change, async (folder, board) => {
    assert.equal(board, 'main');
    await callRoute(canvasRoute, 'GET', undefined, folder, 'canvas/' + copy.id);
    return { ok: true };
  });
  assert.equal(result.ok, true, result.text);
  assert.equal(result.board.id, 'main');
  assert.equal((await readCanvas(root)).nodes[0].text, 'after');
  const retry = await agent(change, async () => ({ ok: true }));
  assert.equal(retry.board.id, copy.id);
  assert.equal(retry.stale, true);
  assert.equal((await readCanvas(root, copy.id)).nodes[0].text, 'before');

  const deleted = await agent({ ...change, base: retry.rev }, async () => {
    rmSync(join(root, BOARDS_DIR, copy.id + '.json'));
    return { ok: true };
  });
  assert.equal(deleted.ok, false);
  assert.equal((await agent({})).boards.length, 1);
});

test('a flush timeout prunes only the page registration it waited on', async () => {
  const root = '/tmp/of-flush-rejoin-' + process.pid;
  for (const next of ['other', 'main']) {
    boardPageSeen(root, 'main', 'viewer');
    let token;
    const old = requestBoardFlush(root, 'main', (_, d) => { token = d.canvasFlush.token; }, 20);
    boardPageSeen(root, next, 'viewer');
    assert.equal(noteBoardFlushAck(root, token, 'other', 'viewer', true), false);
    assert.equal(noteBoardFlushAck(root + '-different', token, 'main', 'viewer', true), false);
    assert.equal((await old).ok, false);
    let asked = false;
    const live = await requestBoardFlush(root, next, (_, d) => {
      asked = true;
      noteBoardFlushAck(root, d.canvasFlush.token, next, 'viewer', true);
    }, 100);
    assert.equal(asked, true);
    assert.equal(live.ok, true);
    boardPageSeen(root, next, 'viewer', true);
  }
});

test('a save-library read waits for the visible version and fails closed if a page cannot save', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-library-flush-'));
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    const put = (path) => writeCanvas(root, { nodes: [{ id: 'pic', x: 0, y: 0, path }], edges: [] });
    await put('assets/v1.png');
    const read = (flush) => callRoute(agentCanvasRoute, 'POST', { folder: root, flush: true },
      () => assert.fail('a read must not announce an edit'), { flush });
    const failed = await read(async () => ({ ok: false, text: 'busy' }));
    assert.equal(failed.code, 'flush-failed');
    const latest = await read(async (_folder, board) => {
      assert.equal(board, 'main');
      await put('assets/v2.png');
      return { ok: true };
    });
    assert.equal(latest.canvas.nodes[0].path, 'assets/v2.png');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

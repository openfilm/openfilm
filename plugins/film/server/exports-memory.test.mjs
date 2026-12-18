/* an export whose render processes run out of memory, each played here: what Studio asks of the next, says and keeps */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import timers from 'node:timers/promises';
import { createExports } from './exports.mjs';

const ffmpeg = { skip: spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'ffmpeg not installed' };
const SHORT = { type: 'failed', error: 'ffmpeg: malloc of size 3110400 failed', code: 'ENCODER_OOM', failure: 'memory' };

/**
 * One export of a small film. `says(n, opts, parts)`: what render process `n` says; `wait`: what a second waited is here;
 * `commit`: as on Windows, with this much left to allocate; `ask`, `files`: what is asked for besides, and the project's;
 * `fails(args)`: what an ffmpeg of Studio's own says as it fails, where it does.
 * @param {import('node:test').TestContext} t
 */
function exporting(t, says, { wait = () => new Promise((r) => setImmediate(r)), commit, ask = {}, files = {}, fails = () => '' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'of-export-memory-'));
  const before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  const folder = join(home, 'output'), parts = join(home, 'parts');
  for (const dir of [folder, parts]) mkdirSync(dir);
  writeFileSync(join(home, 'film.html'), '<meta name="viewport" content="width=640, height=360"><section></section>');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, name)), { recursive: true });
    writeFileSync(join(home, name), text);
  }
  const asked = [], seen = [], told = [];
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  if (commit) {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    process.getSystemMemoryInfo = () => ({ swapFree: commit() / 1024 });
  }
  let waited = 0;
  const spawn = child.spawn;
  t.mock.method(timers, 'setTimeout', (ms, value, options) => { waited += ms; return wait(options?.signal); });
  t.mock.method(child, 'spawn', (command, args, options) => {
    if (!args[0]?.endsWith('render-worker.mjs')) {
      const error = command === 'ffmpeg' ? fails(args) : '';
      return error ? spawn(process.execPath, ['-e', `process.stderr.write(${JSON.stringify(error)}); process.exitCode = 1`], options) : spawn(command, args, options);
    }
    const worker = new EventEmitter();
    worker.connected = true;
    worker.kill = () => { told.push('kill'); return true; };
    worker.send = (message) => {
      const { opts } = message;
      if (!opts) return told.push(message.type === 'memory' ? message.commit : message.type);
      asked.push(opts);
      setImmediate(async () => {
        const last = (await says(asked.length, opts, parts)).map((m) => { worker.emit('message', m); return m.type; }).at(-1);
        worker.connected = false;
        worker.emit('exit', last === 'done' ? 0 : 1, null);
        worker.emit('close', last === 'done' ? 0 : 1, null);
      });
      return true;
    };
    return worker;
  });
  syncBuiltinESMExports();
  const queue = createExports({ onChange: (j) => { if (j.status === 'running') seen.push({ phase: j.phase, framesDone: j.framesDone, progress: j.progress }); } });
  t.after(async () => {
    await queue.stopAll();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    Object.defineProperty(process, 'platform', platform);
    delete process.getSystemMemoryInfo;
    if (before == null) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before;
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const { id } = queue.start({ id: 'p', name: 'Film', path: home }, { kind: 'video', codec: 'h264', hardware: false, audio: false, ...ask }, { folder });
  const now = () => queue.list('p').find((j) => j.id === id);
  const until = async (done) => { while (!done(now())) await new Promise((r) => setImmediate(r)); return now(); };
  return { asked, seen, told, folder, parts, until, queue, home, cancel: () => queue.cancel(id), waited: () => waited,
    ended: () => until((j) => !['waiting', 'running'].includes(j.status)),
    log: () => JSON.parse(readFileSync(join(home, 'logs', 'exports.log'), 'utf8').trim().split('\n').at(-1)) };
}
const drawing = (browsers, kept, done, parts) => [{ type: 'workerLimit', limit: browsers }, { type: 'kept', frames: kept, folder: parts }, { type: 'progress', done, total: 120 }];

test('an export that runs out of memory waits for it, then goes on from what it finished with half the browsers', { timeout: 20_000 }, async (t) => {
  const run = exporting(t, (n, opts, parts) => {
    if (n === 1) return [...drawing(4, 24, 50, parts), SHORT];
    if (n === 2) return [...drawing(2, 48, 60, parts), SHORT];
    writeFileSync(opts.out, 'complete');
    return [...drawing(1, 48, 48, parts), { type: 'progress', done: 120, total: 120 }, { type: 'done', result: {} }];
  });
  const done = await run.ended();
  assert.equal(done.status, 'done', done.error);
  assert.equal(readFileSync(done.out, 'utf8'), 'complete');
  assert.deepEqual(run.asked.map((o) => o.startWith), [undefined, 2, 1]);
  assert.ok(run.waited() >= 4000, 'memory is given time to come back');
  const phases = run.seen.map((j) => j.phase).filter((phase, i, all) => phase !== all[i - 1]);
  assert.deepEqual(phases.filter((phase) => phase === 'memory' || phase === 'retrying'), ['memory', 'retrying', 'memory', 'retrying']);
  for (const key of ['framesDone', 'progress']) assert.ok(run.seen.every((j, i) => !i || j[key] >= run.seen[i - 1][key]), `${key} never goes back`);
  assert.equal(done.lowMemory, undefined);
  assert.deepEqual(run.log().renderRetries.map(({ failure, browsers, kept }) => ({ failure, browsers, kept })),
    [{ failure: 'memory', browsers: 4, kept: 24 }, { failure: 'memory', browsers: 2, kept: 48 }]);
});

test('memory that never comes back: the export says what to do, and keeps what it finished', { timeout: 20_000 }, async (t) => {
  const run = exporting(t, (n, opts, parts) => [...drawing(2, 24, 30, parts), SHORT]);
  const failed = await run.ended();
  assert.equal(failed.status, 'failed');
  assert.equal(run.asked.length, 9, 'the one that finished a part, and eight that finished nothing more');
  assert.deepEqual([failed.lowMemory, failed.resumable], [true, true]);
  assert.match(failed.error, /^this computer is out of memory: close some apps, or lower the resolution, then export again$/);
  assert.ok(existsSync(run.parts), 'its parts are there for the next export');
  assert.deepEqual(readdirSync(run.folder), [], 'nothing half made');
});

/* not memory, but played the same way: graphics that stopped answering in every browser the film was drawn in */
test('graphics that never answer as the export gets ready: drawn again in new browsers, then the export says what to do (#705)', { timeout: 20_000 }, async (t) => {
  const stuck = { type: 'failed', error: 'the browser drawing the film did not say which graphics chip draws it in 30 s: its graphics stopped answering', code: 'EXPORT_GRAPHICS_STUCK', failure: 'passing' };
  const run = exporting(t, () => [stuck]);
  const failed = await run.ended();
  assert.equal(failed.status, 'failed');
  assert.equal(run.asked.length, 4, 'a render process for each try');
  assert.deepEqual([failed.graphicsStuck, failed.lowMemory, failed.diskFull], [true, undefined, undefined]);
  assert.match(failed.error, /^the graphics stopped answering as the export got ready: update the graphics driver, then export again$/);
});

test('a failed export asked again goes on into the same file, from the parts it finished (#674)', { timeout: 20_000 }, async (t) => {
  const run = exporting(t, (n, opts, parts) => {
    if (n <= 9) return [...drawing(2, 24, 30, parts), SHORT];
    writeFileSync(opts.out, 'complete');
    return [...drawing(1, 120, 120, parts), { type: 'progress', done: 120, total: 120 }, { type: 'done', result: {} }];
  });
  const failed = await run.ended();
  assert.equal(failed.resumable, true);
  assert.ok(existsSync(run.parts));
  const asked = run.queue.againAsk('p', failed.id);
  assert.ok(asked);
  const [again] = await run.queue.submit({ id: 'p', name: 'Film', path: run.home }, { jobs: [asked.ask], folder: asked.folder });
  let done;
  while (!['done', 'failed'].includes((done = run.queue.list('p').find((j) => j.id === again.id))?.status)) await new Promise((r) => setImmediate(r));
  assert.equal(done.status, 'done', done.error);
  assert.equal(run.asked.length, 10);
  assert.ok(run.asked[0].resumeAs, 'the first goes on from its parts');
  assert.equal(run.asked[9].resumeAs, run.asked[0].resumeAs, 'the one asked again too, into the same file');
  assert.equal(done.out, run.asked[0].resumeAs);
  assert.equal(readFileSync(done.out, 'utf8'), 'complete');
});

test('an export cancelled while it waits for memory ends at once, its parts with it', { timeout: 20_000 }, async (t) => {
  const run = exporting(t, (n, opts, parts) => [...drawing(2, 24, 30, parts), SHORT],
    { wait: (signal) => new Promise((_, fail) => { signal.addEventListener('abort', () => fail(signal.reason), { once: true }); }) });
  await run.until((j) => j.phase === 'memory');
  await new Promise((r) => setTimeout(r, 50));
  run.cancel();
  assert.equal((await run.ended()).status, 'cancelled');
  assert.equal(run.asked.length, 1);
  assert.equal(existsSync(run.parts), false);
  assert.deepEqual(readdirSync(run.folder), []);
});

test('Windows with little left to allocate: the export draws on, and tells what it draws in how much there is', { timeout: 20_000 }, async (t) => {
  let commit = 2.3 * 2 ** 30;
  const run = exporting(t, async (n, opts, parts) => {
    /* nearly none for a second and a half, as the reading of #675 was when its export was stopped */
    commit = 100 * 2 ** 20;
    await new Promise((r) => setTimeout(r, 1500));
    writeFileSync(opts.out, 'complete');
    return [...drawing(1, 120, 120, parts), { type: 'done', result: {} }];
  }, { commit: () => commit });
  const done = await run.ended();
  assert.equal(done.status, 'done', done.error);
  assert.equal(run.asked.length, 1, 'drawn once, to its end');
  assert.equal(run.told[0], 2.3 * 2 ** 30, 'said before anything is asked of it');
  assert.ok(run.told.length > 1 && run.told.slice(1).every((said) => said === 100 * 2 ** 20), `and as it changes, with nothing told to stop: ${run.told}`);
  const [memory] = run.log().renderMemory;
  assert.deepEqual([memory.commitAvailableAtStartBytes, memory.minCommitAvailableBytes, memory.workers], [2.3 * 2 ** 30, 100 * 2 ** 20, 1]);
});

test('the cover, put in once the film is drawn, runs out of memory: it is put in later, the film not drawn again', { ...ffmpeg, timeout: 30_000 }, async (t) => {
  let failed = 0;
  const run = exporting(t, (n, opts, parts) => {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:size=640x360:rate=30', '-frames:v', '12', '-pix_fmt', 'yuv420p', opts.out]);
    return [...drawing(1, 120, 120, parts), { type: 'done', result: {} }];
  }, {
    ask: { cover: 'covers/green' },
    files: { 'covers/green/film.html': '<meta name="viewport" content="width=640, height=360"><section></section>' },
    fails: (args) => (args.some((arg) => arg.includes('eq(n,0)')) && failed++ === 0 ? 'x264 [error]: malloc of size 3110400 failed' : ''),
  });
  const done = await run.ended();
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual([run.asked.length, failed], [1, 2]);
  assert.deepEqual(run.seen.map((j) => j.phase).filter((phase, i, all) => phase !== all[i - 1] && /cover|memory|retrying|saving/.test(phase)), ['cover', 'memory', 'retrying', 'saving']);
  const red = execFileSync('ffmpeg', ['-v', 'error', '-i', done.out, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).filter((_, i) => i % 3 === 0);
  assert.equal(red.length, 12);
  assert.ok(red[0] < 30 && red.subarray(1).every((value) => value > 200), `its first frame the cover, the rest as drawn: ${[...red]}`);
});

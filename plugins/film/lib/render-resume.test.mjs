import { test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alignRateWindows, checkedParts, chunkFolder, chunkStore, chunksOf, plannedFor, removeLetGo, settingsOf, signature, sweep } from './render-resume.mjs';
import { framesIn } from './direct.mjs';
import { checkedSurfaceHash } from './surface-check.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'of-resume-'));

test('checkpoint probes are bounded, publish in order and drain active checks on error', async () => {
  const first = Promise.withResolvers();
  const order = [];
  const completed = await checkedParts([1, 2, 3], 2, async n => {
    order.push(n);
    if (n === 1) await first.promise;
    if (n === 2) first.resolve();
    if (n === 1) assert.deepEqual(order, [1, 2]);
    return n !== 2;
  });
  assert.deepEqual(completed, [{ chunk: 1, result: true }, { chunk: 2, result: false }, { chunk: 3, result: true }]);
  const closed = [];
  const failed = checkedParts([1, 2, 3], 2, async n => {
    if (n === 1) throw new Error('bad stream');
    await new Promise(resolve => setImmediate(resolve));
    closed.push(n);
  });
  await assert.rejects(failed, /bad stream/);
  assert.deepEqual(closed, [2]);
  await assert.rejects(checkedParts([], 0, async () => true), /concurrency/);
});

test('a late external request or color failure invalidates even previously checked parts', async t => {
  const dir = scratch();
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  let external = false, colorFailed = false;
  const store = chunkStore(dir, join(dir, 'out.mp4'), '.mp4', { canReuse: () => !external && !colorFailed });
  t.after(() => store.close(true));
  await store.start('resume');
  const chunks = chunksOf(0, 6 * 30, 30);
  for (const chunk of chunks) {
    writeFileSync(store.drawing(chunk), 'checkpoint');
    await store.finished(chunk, new Map());
  }
  for (const invalidAt of [0, 2]) {
    external = colorFailed = false;
    const probes = [];
    const saved = await checkedParts(chunks, 2, async chunk => {
      probes.push(chunk);
      await new Promise(resolve => setImmediate(resolve));
      if (chunk === chunks[invalidAt]) {
        if (invalidAt === 0) external = true;
        else colorFailed = true;
      }
      return 'verified stream';
    }, { ready: store.done });
    assert.deepEqual(saved, []);
    assert.deepEqual(probes, chunks.slice(0, invalidAt + 2), 'no further files were opened');
  }
});

test('checkpoint cancellation drains packet and surface probes through child close', { timeout: 5000 }, async t => {
  const active = [];
  t.mock.method(child, 'execFile', (tool, args, options, done) => {
    assert.equal(tool, 'ffprobe');
    // The process has exited. Its file and stdio handles have not closed.
    const proc = Object.assign(new EventEmitter(), { pid: 1, exitCode: 0 });
    active.push({ proc, done });
    return proc;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const control = new AbortController(), { signal } = control;
  const reason = new Error('browser closed');
  let finished = false;
  const checking = checkedParts([1, 2, 3], 2, n => n === 1 ? framesIn('a.mp4', signal)
    : checkedSurfaceHash('b.mp4', { size: { w: 128, h: 72 }, rate: { num: 30, den: 1 }, count: 8, signal }),
  { signal }).finally(() => { finished = true; });
  const failure = assert.rejects(checking, error => error === reason);
  control.abort(reason);
  for (const { done } of active) done(new Error('cancelled'), '', '');
  assert.equal(active.length, 2);
  for (const { proc } of active) {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false, 'cleanup is still blocked');
    proc.emit('close');
  }
  await failure;
  assert.equal(active.length, 2, 'no probes launched after cancellation');
});

test('draft staging never sweeps siblings or leaves a failed layer in the export', async () => {
  const dir = scratch();
  try {
    const sibling = '.parts-99999999-neighbour';
    mkdirSync(join(dir, sibling));
    const store = chunkStore(dir, join(dir, 'layer.mov'), '.mov', { ephemeral: true });
    await store.start('draft');
    const chunk = { a: 0, b: 3 };
    writeFileSync(store.drawing(chunk), 'picture');
    await store.finished(chunk, new Map());
    assert.ok(existsSync(store.file(chunk)));
    store.close(false);
    assert.deepEqual(readdirSync(dir), [sibling]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a film is cut in chunks of whole seconds, one to ten, by its frames alone: every frame once, in order, each seam on a whole millisecond', () => {
  const cover = (chunks, f0, f1) => {
    assert.equal(chunks[0].a, f0);
    assert.equal(chunks.at(-1).b, f1);
    chunks.slice(1).forEach((c, i) => assert.equal(c.a, chunks[i].b));
  };
  /* half an hour at 30 fps: ten-second chunks */
  const long = chunksOf(0, 54_000, 30);
  cover(long, 0, 54_000);
  assert.equal(long.length, 180);
  assert.equal(long[0].b, 300);
  /* thirty seconds: two-second chunks, fifteen of them, for the browsers to share (never 56 frames: 1.8667 s is no
     whole number of milliseconds, and each seam would slip off the frame grid) */
  const short = chunksOf(0, 900, 30);
  cover(short, 0, 900);
  assert.equal(short[0].b, 60);
  assert.equal(short.length, 15);
  /* the common rates that are not whole: a chunk is round(fps) frames, 1001 ms exactly */
  assert.equal(chunksOf(0, 600, 29.97)[0].b, 60);
  assert.equal(chunksOf(0, 2000, 23.976)[0].b, 144);
  assert.equal(chunksOf(0, 100_000, 59.94)[0].b, 600);
  /* a second or less: one chunk; a stretch of a film starts where it starts */
  assert.deepEqual(chunksOf(0, 30, 30), [{ a: 0, b: 30 }]);
  cover(chunksOf(95, 400, 30), 95, 400);
  assert.equal(chunksOf(95, 400, 30)[0].b, 125);
});

test('a render held to a bitrate has chunks of five seconds at least, a shorter last one joined to the one before', () => {
  const seconds = (chunks) => chunks.map((c) => (c.b - c.a) / 30);
  /* twelve seconds: five, then seven (two would not settle at the rate) */
  assert.deepEqual(seconds(chunksOf(0, 360, 30, 5)), [5, 7]);
  assert.deepEqual(seconds(chunksOf(0, 1200, 30, 5)), [5, 5, 5, 5, 5, 5, 5, 5]);
  /* a long film keeps its ten-second chunks; one of three seconds is one chunk */
  assert.deepEqual(seconds(chunksOf(0, 54_000, 30, 5)).slice(0, 2), [10, 10]);
  assert.deepEqual(seconds(chunksOf(0, 90, 30, 5)), [3]);
  /* without it, as before */
  assert.deepEqual(seconds(chunksOf(0, 360, 30)), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
});

test('a small file is known by what is in it, a large one by its size and time; one gone is nothing', () => {
  const dir = scratch();
  try {
    const small = join(dir, 'film.html');
    writeFileSync(small, '<film>');
    const was = signature(small);
    writeFileSync(small, '<film>');
    utimesSync(small, new Date(), new Date(Date.now() + 5000));
    assert.equal(signature(small), was, 'saved again unchanged: the same film');
    writeFileSync(small, '<film >');
    assert.notEqual(signature(small), was);
    const large = join(dir, 'a.mp4');
    writeFileSync(large, Buffer.alloc(2 ** 20 + 1));
    const big = signature(large);
    assert.match(big, /^1048577:/);
    utimesSync(large, new Date(), new Date(Date.now() + 5000));
    assert.notEqual(signature(large), big, 'written again');
    assert.equal(signature(join(dir, 'gone.mp4')), '');
    const when = new Date(Date.now() - 60_000);
    when.setMilliseconds(0);
    utimesSync(large, when, when);
    const keptSign = signature(large);
    const part = join(dir, 'a.mp4.next');
    writeFileSync(part, Buffer.alloc(2 ** 20 + 1, 1));
    utimesSync(part, when, when);
    renameSync(part, large);
    assert.notEqual(signature(large), keptSign, 'a whole new file under the same name, size and date');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a stopped render keeps its whole chunks; the next with the same settings and files uses them, any other starts clean', async () => {
  const dir = scratch();
  const renderDir = join(dir, '.openfilm', 'cache', 'render');
  const out = join(dir, 'film.mp4');
  const asset = join(dir, 'a.png');
  const settings = settingsOf({ fps: '30', size: { w: 320, h: 180 } });
  const draw = (store, c) => writeFileSync(store.drawing(c), 'frames');
  try {
    writeFileSync(asset, 'picture');
    const used = new Map([[asset, signature(asset)]]);
    const [c0, c1, c2] = chunksOf(0, 90, 30);
    let store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.folder, chunkFolder(renderDir, out));
    assert.equal(store.kept, null);
    await store.start(settings);
    draw(store, c0);
    await store.finished(c0, used);
    draw(store, c1); // cut off as it was drawn
    store.close(false);
    assert.deepEqual(readdirSync(store.folder).sort(), ['chunk-0-30.mp4', ...(process.platform === 'darwin' ? ['chunks.log'] : []), 'resume.json']);

    /* the same settings, the files as they were: the chunk is used, the one cut off drawn again */
    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, settings);
    await store.start(settings);
    assert.deepEqual([c0, c1, c2].map((c) => store.done(c)), [true, false, false]);
    draw(store, c1);
    await store.finished(c1, used);
    store.close(false);

    /* a file the chunks were drawn from changed: nothing is used */
    writeFileSync(asset, 'another picture');
    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, null);
    await store.start(settings);
    assert.deepEqual([c0, c1].map((c) => store.done(c)), [false, false]);
    draw(store, c0);
    await store.finished(c0, new Map([[asset, signature(asset)]]));
    store.close(false);

    /* other settings: nothing is used */
    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, settings);
    await store.start(settingsOf({ fps: '25', size: { w: 320, h: 180 } }));
    assert.equal(store.done(c0), false);

    /* a render that ended takes its chunks away */
    store.close(true);
    assert.equal(existsSync(store.folder), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('macOS resume redraws a rewritten, truncated, or unrecorded chunk and retains its verified neighbors', { skip: process.platform !== 'darwin' }, async () => {
  const dir = scratch();
  const open = () => chunkStore(dir, join(dir, 'film.mp4'), '.mp4');
  const chunks = chunksOf(0, 120, 30);
  try {
    let store = open();
    await store.start('same film');
    for (const c of chunks.slice(0, 3)) {
      writeFileSync(store.drawing(c), 'original');
      await store.finished(c, new Map());
    }
    store.close(false);
    writeFileSync(store.file(chunks[0]), 'modified');
    writeFileSync(store.file(chunks[1]), '');
    writeFileSync(store.file(chunks[3]), 'original');
    store = open();
    await store.start('same film');
    assert.deepEqual(chunks.map(c => store.done(c)), [false, false, true, false]);
    store.close(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Windows 不续用修复前渲染的视频分块', { skip: process.platform !== 'win32' }, async () => {
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  const { version } = JSON.parse(readFileSync(new URL(import.meta.resolve('openfilm/package.json')), 'utf8'));
  const settings = { fps: '30' };
  const old = JSON.stringify({ openfilm: version, ...settings });
  const [part] = chunksOf(0, 30, 30);
  let store = chunkStore(renderDir, out, '.mp4');
  try {
    await store.start(old);
    writeFileSync(store.drawing(part), '旧画面');
    await store.finished(part, new Map());
    store.close(false);

    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, old);
    await store.start(settingsOf(settings));
    assert.equal(store.done(part), false);
  } finally {
    store.close(true);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a second render of the same file while one draws it draws apart, and takes its own folder away however it ends', async () => {
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  try {
    const first = chunkStore(renderDir, out, '.mp4');
    await first.start('a');
    const second = chunkStore(renderDir, out, '.mp4');
    assert.equal(second.private, true);
    assert.notEqual(second.folder, first.folder);
    await second.start('a');
    second.close(false);
    assert.equal(existsSync(second.folder), false);
    first.close(false);
    /* once the first stopped, a render uses its folder */
    const third = chunkStore(renderDir, out, '.mp4');
    assert.equal(third.private, false);
    assert.equal(third.kept, 'a');
    third.close(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('chunks no one resumed in two weeks, and the parts of a process that is gone, are swept away; a running one\'s stay', async () => {
  const dir = scratch();
  const old = join(dir, '.chunks-old');
  const recent = join(dir, '.chunks-recent');
  const owned = join(dir, '.chunks-owned');
  const living = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30_000)']);
  const dead = spawn(process.execPath, ['-e', '']);
  await new Promise((done) => dead.on('exit', done));
  try {
    for (const folder of [old, recent, owned]) { mkdirSync(folder); writeFileSync(join(folder, 'resume.json'), '{}'); }
    const weeksAgo = new Date(Date.now() - 15 * 864e5);
    for (const folder of [old, owned]) utimesSync(join(folder, 'resume.json'), weeksAgo, weeksAgo);
    writeFileSync(join(owned, 'owner'), String(living.pid));
    for (const pid of [dead.pid, living.pid, process.pid]) mkdirSync(join(dir, `.parts-${pid}`));
    mkdirSync(join(dir, `.parts-${dead.pid}-0a1b2c`));
    /* the pages' pictures a composing render left (held on Windows past its end), and a running one's */
    mkdirSync(join(dir, `.pages-${dead.pid}-Ab12Cd`));
    mkdirSync(join(dir, `.pages-${living.pid}-Ef34Gh`));
    mkdirSync(join(dir, 'kept-render.mp4'));
    sweep(dir);
    assert.deepEqual(readdirSync(dir).sort(), ['.chunks-owned', '.chunks-recent', `.pages-${living.pid}-Ef34Gh`, `.parts-${living.pid}`, `.parts-${process.pid}`, 'kept-render.mp4'].sort());
  } finally {
    living.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** `file` held with no sharing, as an encoder holds what it writes on Windows, for `ms`: says when it is held. */
function heldFor(file, ms) {
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$f = [IO.File]::Open($env:OPENFILM_TEST_HELD_PATH, 'Open', 'ReadWrite', 'None'); 'held'; Start-Sleep -Milliseconds ${ms}; $f.Close()`], {
    env: { ...process.env, OPENFILM_TEST_HELD_PATH: file }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const letGo = new Promise((resolve) => child.on('close', resolve));
  return new Promise((resolve) => child.stdout.once('data', () => resolve({ letGo })));
}

for (const [settings, what] of [['a', 'the same settings'], ['b', 'other settings']]) {
  test(`a render started again with ${what} waits for the file its last encoder still holds`, { skip: process.platform === 'win32' ? false : 'Windows keeps a file held' }, async () => {
    const dir = scratch();
    const renderDir = join(dir, 'render');
    const out = join(dir, 'film.mp4');
    let letGo;
    try {
      const first = chunkStore(renderDir, out, '.mp4');
      await first.start('a');
      first.close(false);
      const drawing = join(first.folder, 'drawing-0-30.mp4');
      writeFileSync(drawing, 'cut off');
      ({ letGo } = await heldFor(drawing, 800));
      await chunkStore(renderDir, out, '.mp4').start(settings);
      assert.equal(existsSync(drawing), false);
    } finally {
      await letGo;
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('a held file is tried again until it is let go or the wait ends; any other error is told at once', async () => {
  const held = (code) => Object.assign(new Error(code), { code });
  let tries = 0;
  await removeLetGo('x', {}, { every: 1, rm: () => { if (++tries < 3) throw held('EPERM'); } });
  assert.equal(tries, 3);
  await assert.rejects(removeLetGo('x', {}, { limit: 5, every: 1, rm: () => { throw held('EBUSY'); } }), { code: 'EBUSY' });
  tries = 0;
  await assert.rejects(removeLetGo('x', {}, { rm: () => { tries++; throw held('EISDIR'); } }), { code: 'EISDIR' });
  assert.equal(tries, 1);
});

test('a manifest or chunk another program holds (Windows: EBUSY) is waited for, and one held past the wait never stops the render', async () => {
  const held = (from, to) => Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}' -> '${to}'`), { code: 'EBUSY' });
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  const asset = join(dir, 'a.png');
  const draw = (store, c) => writeFileSync(store.drawing(c), `frames ${c.a}`);
  try {
    writeFileSync(asset, 'picture');
    const used = new Map([[asset, signature(asset)]]);
    const [c0, c1, c2] = chunksOf(0, 90, 30);

    /* held a moment (a virus scanner reading the manifest just written): renamed once let go, the chunks kept */
    let refusals = 2;
    let store = chunkStore(renderDir, out, '.mp4', { wait: { every: 1 }, rename: (from, to) => {
      if (to.endsWith('resume.json') && refusals-- > 0) throw held(from, to);
      renameSync(from, to);
    } });
    await store.start('a');
    draw(store, c0);
    await store.finished(c0, used);
    assert.equal(store.file(c0), join(store.folder, 'chunk-0-30.mp4'));
    store.close(false);
    assert.deepEqual(readdirSync(store.folder).sort(), ['chunk-0-30.mp4', ...(process.platform === 'darwin' ? ['chunks.log'] : []), 'resume.json']);

    /* held for good, as 2026-11-30's 剪映 drafts, whatever it is called: every chunk is still there to join, from where it
       was drawn, and the render keeps nothing (a later one could not know what its chunks were drawn from) */
    store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 }, rename: (from, to) => {
      if (to.endsWith('.json')) throw held(from, to);
      renameSync(from, to);
    } });
    await store.start('b');
    for (const c of [c0, c1, c2]) {
      draw(store, c);
      await store.finished(c, used);
    }
    assert.deepEqual([c0, c1, c2].map((c) => readFileSync(store.file(c), 'utf8')), ['frames 0', 'frames 30', 'frames 60']);
    assert.equal(existsSync(join(store.folder, 'resume.json')), false, 'no manifest left to be resumed from');
    assert.match(store.close(false) ?? '', /^EBUSY: .*resume/, 'what kept it from being kept is said');
    assert.equal(existsSync(store.folder), false);

    /* a chunk itself held past the wait (a program backing the folder up, reading it): used where it was drawn */
    store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 }, rename: (from, to) => {
      if (to.endsWith('.mp4')) throw held(from, to);
      renameSync(from, to);
    } });
    await store.start('c');
    draw(store, c0);
    await store.finished(c0, used);
    assert.equal(store.file(c0), store.drawing(c0));
    assert.equal(readFileSync(store.file(c0), 'utf8'), 'frames 0');
    store.close(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest or chunk held past the wait is kept after all once it is let go, with a later chunk or as the render stops', async () => {
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  const asset = join(dir, 'a.png');
  const chunks = chunksOf(0, 90, 30);
  try {
    writeFileSync(asset, 'picture');
    const used = new Map([[asset, signature(asset)]]);
    /* what is held, and which chunk it is let go before (3: only as the render stops) */
    for (const [what, letGo] of /** @type {[string, number][]} */ ([['resume.json', 1], ['resume.json', 3], ['chunk-0-30.mp4', 3]])) {
      const settings = `${what} ${letGo}`;
      let held = true;
      const store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 }, rename: (from, to) => {
        if (held && to.endsWith(what)) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}' -> '${to}'`), { code: 'EBUSY' });
        renameSync(from, to);
      } });
      await store.start(settings);
      for (const [i, c] of chunks.entries()) {
        if (i === letGo) held = false;
        writeFileSync(store.drawing(c), `frames ${c.a}`);
        await store.finished(c, used);
        assert.equal(readFileSync(store.file(c), 'utf8'), `frames ${c.a}`, settings);
      }
      held = false;
      /* one cut off as it was drawn is not kept */
      writeFileSync(store.drawing({ a: 90, b: 120 }), 'half');
      store.close(false);

      const next = chunkStore(renderDir, out, '.mp4');
      assert.equal(next.kept, settings);
      await next.start(settings);
      assert.deepEqual(chunks.map((c) => next.done(c)), [true, true, true], settings);
      assert.deepEqual(chunks.map((c) => readFileSync(next.file(c), 'utf8')), ['frames 0', 'frames 30', 'frames 60'], settings);
      assert.equal(next.done({ a: 90, b: 120 }), false);
      next.close(true);
    }

    /* a render that is not to be kept is not, whatever is let go */
    const store = chunkStore(renderDir, out, '.mp4');
    await store.start('discarded');
    writeFileSync(store.drawing(chunks[0]), 'frames 0');
    store.discard();
    await store.finished(chunks[0], used);
    store.close(false);
    assert.equal(existsSync(store.folder), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest held for good is written under another name, and one refused later takes nothing back from what was kept (#898)', async () => {
  const refuse = (/** @type {string} */ to) => { throw Object.assign(new Error(`EBUSY: resource busy or locked, rename -> '${to}'`), { code: 'EBUSY' }); };
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  const [first, second] = [join(dir, 'a.png'), join(dir, 'b.png')];
  const chunks = chunksOf(0, 90, 30);
  const usedOf = (/** @type {string[]} */ ...files) => new Map(files.map((f) => [f, signature(f)]));
  /** Each chunk drawn, the last with a file more. */
  const drawAll = async (/** @type {ReturnType<typeof chunkStore>} */ store) => {
    const kept = [];
    for (const [i, c] of chunks.entries()) {
      writeFileSync(store.drawing(c), `frames ${c.a}`);
      kept.push(await store.finished(c, i < 2 ? usedOf(first) : usedOf(first, second)));
      assert.equal(readFileSync(store.file(c), 'utf8'), `frames ${c.a}`);
    }
    return kept;
  };
  try {
    writeFileSync(first, 'picture');
    writeFileSync(second, 'another');
    /* `resume.json` held from the second chunk on, for good: the older one there says less, and is not what is read */
    let holds = false;
    let store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 }, rename: (from, to) => {
      if (holds && to.endsWith('resume.json')) refuse(to);
      renameSync(from, to);
    } });
    await store.start('a', 3);
    holds = true;
    assert.deepEqual(await drawAll(store), [true, true, true]);
    assert.equal(store.close(false), null);
    writeFileSync(join(store.folder, 'resume.json'), JSON.stringify({ settings: 'a', browsers: 1, files: {} }));
    assert.equal(plannedFor(renderDir, out), 3);
    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, 'a');
    await store.start('a', 3);
    assert.deepEqual(chunks.map(store.done), [true, true, true]);
    store.close(false);
    writeFileSync(second, 'changed');
    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, null, 'what the newest one names counts');
    store.close(true);
    writeFileSync(second, 'another');

    /* refused by every name once two chunks are kept: those two stay, the third is said to be lost */
    holds = false;
    store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 }, rename: (from, to) => {
      if (holds && to.endsWith('.json')) refuse(to);
      renameSync(from, to);
    } });
    await store.start('b');
    for (const c of chunks.slice(0, 2)) { writeFileSync(store.drawing(c), `frames ${c.a}`); await store.finished(c, usedOf(first)); }
    holds = true;
    writeFileSync(store.drawing(chunks[2]), 'frames 60');
    assert.equal(await store.finished(chunks[2], usedOf(first, second)), false);
    assert.match(store.close(false) ?? '', /EBUSY/);
    store = chunkStore(renderDir, out, '.mp4');
    assert.equal(store.kept, 'b');
    await store.start('b');
    assert.deepEqual(chunks.map(store.done), [true, true, false]);
    store.close(true);

    /* a chunk held even as the render stops is noted where it was drawn, and used from there or under its name */
    for (const stillHeld of [false, true]) {
      const wait = { limit: 5, every: 1 };
      const rename = (/** @type {string} */ from, /** @type {string} */ to) => { if (to.endsWith('chunk-0-30.mp4')) refuse(to); renameSync(from, to); };
      store = chunkStore(renderDir, out, '.mp4', { wait, rename });
      await store.start('c');
      assert.deepEqual(await drawAll(store), [true, true, true]);
      writeFileSync(store.drawing({ a: 90, b: 120 }), 'half');
      assert.equal(store.close(false), null);
      store = chunkStore(renderDir, out, '.mp4', stillHeld ? { wait, rename } : {});
      await store.start('c');
      assert.deepEqual(chunks.map(store.done), [true, true, true]);
      assert.deepEqual(chunks.map((c) => readFileSync(store.file(c), 'utf8')), ['frames 0', 'frames 30', 'frames 60']);
      assert.equal(store.file(chunks[0]), stillHeld ? store.drawing(chunks[0]) : join(store.folder, 'chunk-0-30.mp4'));
      assert.equal(store.done({ a: 90, b: 120 }), false);
      store.close(true);
      assert.equal(existsSync(store.folder), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest of another render that cannot be removed does not stop this one', { skip: process.platform !== 'darwin' }, async () => {
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  const [c] = chunksOf(0, 30, 30);
  let store = chunkStore(renderDir, out, '.mp4');
  await store.start('a');
  writeFileSync(store.drawing(c), 'old');
  await store.finished(c, new Map());
  store.close(false);
  const manifest = join(store.folder, 'resume.json');
  /* no one may change or remove it, as one another program holds open */
  execFileSync('chflags', ['uchg', manifest]);
  try {
    store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 } });
    await store.start('b');
    assert.equal(store.done(c), false);
    writeFileSync(store.drawing(c), 'new');
    assert.equal(await store.finished(c, new Map()), true);
    store.close(false);
    store = chunkStore(renderDir, out, '.mp4', { wait: { limit: 5, every: 1 } });
    assert.equal(store.kept, 'b');
    await store.start('b');
    assert.equal(readFileSync(store.file(c), 'utf8'), 'new');
    store.close(false);
  } finally {
    execFileSync('chflags', ['nouchg', manifest]);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render drawn beside another of the same file goes on from its own parts at its next try (#899)', async () => {
  const dir = scratch();
  const renderDir = join(dir, 'render');
  const out = join(dir, 'film.mp4');
  const chunks = chunksOf(0, 60, 30);
  try {
    const other = chunkStore(renderDir, out, '.mp4');
    await other.start('a');
    const tries = { partsOf: process.pid };
    let store = chunkStore(renderDir, out, '.mp4', tries);
    assert.equal(store.private, false);
    assert.notEqual(store.folder, other.folder);
    await store.start('a');
    writeFileSync(store.drawing(chunks[0]), 'frames 0');
    assert.equal(await store.finished(chunks[0], new Map()), true);
    store.close(false);
    assert.ok(existsSync(store.folder));
    /* the other render over or not, it goes on in its own folder */
    other.close(true);
    const { folder } = store;
    store = chunkStore(renderDir, out, '.mp4', { ...tries, partsIn: folder });
    assert.equal(store.folder, folder);
    assert.equal(store.kept, 'a');
    await store.start('a');
    assert.deepEqual(chunks.map(store.done), [true, false]);
    store.close(true);
    assert.equal(existsSync(folder), false);
    /* only a folder of this project's renders is taken */
    const elsewhere = join(dir, `.parts-${process.pid}-x`);
    mkdirSync(elsewhere);
    store = chunkStore(renderDir, out, '.mp4', { ...tries, partsIn: elsewhere });
    assert.equal(store.folder, chunkFolder(renderDir, out));
    store.close(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a finished part with an external input stays usable for assembly and cannot be recovered after interruption', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-remote-checkpoint-'));
  const out = join(dir, 'film.mp4'), first = { a: 0, b: 12 }, second = { a: 12, b: 24 };
  let local = true;
  try {
    const store = chunkStore(dir, out, '.mp4', { canReuse: () => local });
    await store.start('same-settings');
    writeFileSync(store.drawing(first), 'local bytes');
    await store.finished(first, new Map());
    local = false;
    writeFileSync(store.drawing(second), 'remote bytes');
    await store.finished(second, new Map());
    assert.equal(readFileSync(store.file(second), 'utf8'), 'remote bytes');
    assert.equal(store.done(first), false);
    store.close(false);
    const retry = chunkStore(dir, out, '.mp4');
    await retry.start('same-settings');
    assert.equal(retry.done(first), true);
    assert.equal(retry.done(second), false);
    retry.close(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('target-bitrate windows can use more already validated footage without reducing their minimum duration', () => {
  const frames = (pairs) => pairs.map(([a, b]) => ({ a, b }));
  const runs = [{ a: 0, b: 480, composed: true }, { a: 480, b: 600, composed: false }, { a: 600, b: 720, composed: true }];
  assert.deepEqual(alignRateWindows(frames([[0, 300], [300, 720]]), runs, 60, 5), frames([[0, 420], [420, 720]]));
  const original = frames([[20, 320], [320, 741]]);
  for (const composed of [true, false]) {
    assert.deepEqual(alignRateWindows(structuredClone(original), [{ a: 20, b: 741, composed }], 60000 / 1001, 5), original);
  }
  assert.deepEqual(alignRateWindows(frames([[4, 180]]), [], 30, 5), frames([[4, 180]]));
  // A native opening shorter than the target window cannot become an independent rate-controlled encoder.
  assert.deepEqual(alignRateWindows(frames([[0, 150], [150, 350]]), [{ a: 0, b: 130, composed: true }, { a: 130, b: 350, composed: false }], 30, 5), frames([[0, 150], [150, 350]]));
});

test('a rate-controlled cut can move to a partial second on a 29.97 fps timeline', () => {
  const fps = 30000 / 1001;
  const input = chunksOf(17, 378, fps, 5);
  assert.deepEqual(input, [{ a: 17, b: 167 }, { a: 167, b: 378 }]);
  const runs = [{ a: 17, b: 199, composed: true }, { a: 199, b: 378, composed: false }];
  assert.deepEqual(alignRateWindows(input, runs, fps, 5), [{ a: 17, b: 199 }, { a: 199, b: 378 }]);
});

test('a long render keeps the original split between its concurrent composition and page queues', () => {
  const windows = [{ a: 0, b: 600 }, { a: 600, b: 1200 }, { a: 1200, b: 1800 }];
  const runs = [{ a: 0, b: 720, composed: true }, { a: 720, b: 900, composed: false }, { a: 900, b: 1800, composed: true }];
  // Moving the two boundaries to 720 and 1020 would leave the page queue only half as much work.
  assert.deepEqual(alignRateWindows(structuredClone(windows), runs, 60, 5), windows);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { chromium } from 'playwright-core';
import { BrowserMemoryError, MEMORY_MAX_MB, footprints, guard, memoryError, memoryExceeded, processesOf } from '../../packages/openfilm/src/browser-memory.mjs';
import { launch } from '../../plugins/film/lib/host.mjs';

/** A browser as the guard sees one: it closes, and disconnects. */
function fakeBrowser() {
  const b = Object.assign(new EventEmitter(), { closed: 0, async close() { this.closed += 1; this.emit('disconnected'); } });
  return b;
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

test('a browser one of whose processes holds more than the most is ended, and says so; one under it is left', async () => {
  const heavy = fakeBrowser();
  let reads = 0;
  guard(/** @type {any} */ (heavy), '--openfilm-browser=test-heavy', { max: 1000, every: 10, read: async () => { reads += 1; return reads < 3 ? [200, 300] : [200, 1500] } });
  for (let i = 0; i < 100 && !heavy.closed; i += 1) await sleep(10);
  assert.equal(heavy.closed, 1, 'closed once');
  assert.equal(memoryExceeded(heavy), 1500);
  const error = memoryError(heavy);
  assert.ok(error instanceof BrowserMemoryError);
  assert.match(error.message, /took more memory than this computer can spare \(1\.5 GB/);
  const after = reads;
  await sleep(60);
  assert.equal(reads, after, 'no longer read');

  const light = fakeBrowser();
  let lightReads = 0;
  guard(/** @type {any} */ (light), '--openfilm-browser=test-light', { max: 1000, every: 10, read: async () => { lightReads += 1; return [900]; } });
  await sleep(80);
  assert.equal(light.closed, 0);
  assert.equal(memoryExceeded(light), null);
  assert.equal(memoryError(light), null);
  /* disconnected by itself: no longer watched */
  light.emit('disconnected');
  const seen = lightReads;
  await sleep(60);
  assert.equal(lightReads, seen);
});

test('the most a browser may hold is a quarter of the machine\'s memory, between 2 and 8 GB', () => {
  assert.ok(MEMORY_MAX_MB >= 2048 && MEMORY_MAX_MB <= 8192);
});

test('the macOS guard still measures a process above its requested minimum', { skip: process.platform !== 'darwin' }, async () => {
  const sizes = await footprints([process.pid], 1);
  assert.ok((sizes.get(process.pid) ?? 0) > 1);
  // Older macOS versions may return all rows. In either mode, this process is below the upper limit.
  const limit = 8192;
  const below = await footprints([process.pid], limit);
  assert.ok((below.get(process.pid) ?? 0) < limit);
});

test('disconnecting while a reading is in flight discards it', async () => {
  const browser = fakeBrowser();
  let reads = 0;
  guard(browser, '--openfilm-browser=test-disconnected', { max: 1, every: 1, read: async () => {
    reads += 1;
    browser.emit('disconnected');
    return [5000];
  } });
  await sleep(30);
  assert.equal(reads, 1);
  assert.equal(browser.closed, 0);
  assert.equal(memoryExceeded(browser), null);
});

test('concurrent Windows working set requests stay separate when a process disappears', { skip: process.platform !== 'win32' }, async () => {
  const [gone, present] = await Promise.all([footprints([2147483647]), footprints([process.pid])]);
  assert.equal(gone.size, 0);
  assert.deepEqual([...present.keys()], [process.pid]);
  const mb = present.get(process.pid);
  assert.ok(mb > 1 && mb < 2 * process.memoryUsage().rss / 1048576, `working set in MB: ${mb}`);
});

test('Windows browsers share a snapshot but receive only their own current pids', { skip: process.platform !== 'win32' }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const writes = [];
  let kills = 0;
  const helper = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill() { kills++; },
  });
  helper.stdin.on('data', data => writes.push(data.toString().trim()));
  t.mock.method(childProcess, 'spawn', () => helper);
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const a = fakeBrowser(), b = fakeBrowser();
  guard(a, '--openfilm-browser=batch-a', { every: 60_000 });
  guard(b, '--openfilm-browser=batch-b', { every: 60_000 });
  try {
    const first = footprints([10, 11]);
    t.mock.timers.tick(6);
    const second = footprints([11, 12, 13]);
    t.mock.timers.tick(4);
    assert.deepEqual(writes, ['10 11 12 13']);
    // An outstanding snapshot must not answer a later request, even for the same pid.
    const later = footprints([11, 13]);
    t.mock.timers.tick(10);
    assert.deepEqual(writes, ['10 11 12 13', '11 13']);
    helper.stdout.write('10=1048576 11=2097152 12=3145728\r\n11=4194304 13=5242880\r\n');
    assert.deepEqual([...(await first)], [[10, 1], [11, 2]]);
    assert.deepEqual([...(await second)], [[11, 2], [12, 3]]);
    assert.deepEqual([...(await later)], [[11, 4], [13, 5]]);
    const sent = footprints([11]);
    t.mock.timers.tick(10);
    const waiting = footprints([12]);
    a.emit('disconnected');
    assert.equal(kills, 0);
    b.emit('disconnected');
    t.mock.timers.tick(10);
    assert.deepEqual(await Promise.all([sent, waiting]), [new Map(), new Map()]);
    assert.equal(writes.length, 3, 'no late read after the last disconnect');
    assert.equal(kills, 1);
  } finally {
    a.emit('disconnected');
    b.emit('disconnected');
    helper.stdout.end();
    helper.stdin.end();
  }
});

test('the Windows guard replaces failed and stalled sessions without acting on stale pids', { skip: process.platform !== 'win32' }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const marker = '--openfilm-browser=test-detached';
  const browser = fakeBrowser();
  const stalled = Promise.withResolvers();
  let sessions = 0, detached = 0;
  browser.newBrowserCDPSession = async () => {
    const attempt = ++sessions;
    return {
      async send() {
        if (attempt === 1) throw new Error('detached');
        if (attempt === 2) return stalled.promise;
        return { processInfo: [{ id: 123 }] };
      },
      async detach() { detached += 1; },
    };
  };
  guard(browser, marker, { every: 60_000 });
  try {
    assert.deepEqual(await processesOf(marker), []);
    const reads = Promise.all([processesOf(marker), processesOf(marker)]);
    await Promise.resolve();
    t.mock.timers.tick(5000);
    assert.deepEqual(await reads, [[], []]);
    assert.equal(sessions, 2);
    assert.equal(detached, 2);
    assert.deepEqual(await processesOf(marker), [123]);
    stalled.resolve({ processInfo: [{ id: 999 }] });
    assert.deepEqual(await processesOf(marker), [123]);
    assert.equal(sessions, 3);
    assert.equal(browser.closed, 0);
    assert.equal(memoryExceeded(browser), null);
  } finally { browser.emit('disconnected'); }
});

test('the Windows guard closes only the over-budget browser, even with multiple browsers sharing the reader', { skip: process.platform !== 'win32', timeout: 30_000 }, async () => {
  const marker = '--openfilm-browser=test-limited';
  const other = '--openfilm-browser=test-ok';
  const a = await chromium.launch({ args: [marker] });
  let b;
  try {
    b = await chromium.launch({ args: [other] });
    guard(b, other, { every: 50 });
    guard(a, marker, { every: 50, max: 1 });
    for (let i = 0; i < 200 && a.isConnected(); i += 1) await sleep(50);
    assert.ok(!a.isConnected());
    assert.ok(memoryExceeded(a) > 1);
    assert.deepEqual(await processesOf(marker), []);
    assert.ok(b.isConnected());
    assert.equal(memoryExceeded(b), null);
    const sizes = await footprints(await processesOf(other));
    assert.ok(sizes.size >= 2);
  } finally {
    await a.close();
    await b?.close();
  }
  assert.deepEqual(await processesOf(other), []);
});

const watched = ['darwin', 'linux', 'win32'].includes(process.platform);

test('a canvas drawn stroke by stroke through a blur stays a few hundred MB in the host\'s browser, its processes found and their memory read', { skip: !watched && 'memory not read on this system', timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    /* the browser's own process: the one started with the host's marker, under this one */
    const cdp = await browser.newBrowserCDPSession();
    const { commandLine } = await cdp.send('SystemInfo.getInfo');
    await cdp.detach();
    const marker = commandLine.match(/--openfilm-browser=[\w-]+/)?.[0];
    assert.ok(marker, 'started with its marker');
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.setContent('<canvas id="c" width="1920" height="1080"></canvas>');
    let peak = 0;
    let reading = true;
    const watch = (async () => {
      while (reading) {
        const sizes = [...(await footprints(await processesOf(/** @type {string} */ (marker)))).values()];
        assert.ok(sizes.length >= 2, 'the browser and the processes it started');
        peak = Math.max(peak, ...sizes);
        await sleep(100);
      }
    })();
    /* each stroke through its own blur: with Skia Graphite, gigabytes a frame */
    for (let frame = 0; frame < 3; frame += 1) {
      await page.evaluate((n) => {
        const g = /** @type {HTMLCanvasElement} */ (document.getElementById('c')).getContext('2d');
        g.fillStyle = '#345';
        g.fillRect(0, 0, 1920, 1080);
        g.filter = 'blur(2px)';
        for (let i = 0; i < 300; i += 1) {
          g.strokeStyle = `rgba(20, 20, 30, ${0.2 + (i % 5) / 10})`;
          g.lineWidth = 2 + (i % 4);
          g.beginPath();
          g.moveTo((i * 37 + n * 11) % 1920, 1080);
          g.quadraticCurveTo((i * 53) % 1920, 900, (i * 71) % 1920, 700 + (i % 9) * 20);
          g.stroke();
        }
        g.filter = 'none';
      }, frame);
      await page.screenshot({ type: 'jpeg' });
    }
    reading = false;
    await watch;
    assert.ok(peak > 20 && peak < 1500, `bounded: ${Math.round(peak)} MB at most`);
    assert.equal(memoryExceeded(browser), null);
  } finally {
    await browser.close();
  }
});

// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('./main.mjs', import.meta.url));

/**
 * A port free now, below every system's range for outgoing connections (Linux's starts at 32768, macOS's and Windows's
 * at 49152): one the system picked from that range can be taken by another connection the moment it is let go.
 */
async function freePort() {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    const free = await new Promise((done) => {
      const s = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => s.close(() => done(true)));
    });
    if (free) return port;
  }
}

/** run.json once it names a Studio that answers and `ok(run)` holds, within `ms`. */
async function until(home, ok, ms = 20_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8'));
      const health = await (await fetch(`${run.origin}/api/health`, { signal: AbortSignal.timeout(1000) })).json();
      if (health?.product === 'openfilm-studio' && ok(run)) return run;
    } catch { /* not yet */ }
    await delay(200);
  }
  throw new Error('Studio did not come up');
}

test('a Studio that ends unexpectedly is started again on the same address; one asked to quit is not', { timeout: 90_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'of-main-'));
  const port = await freePort();
  const supervisor = spawn(process.execPath, [MAIN], {
    env: {
      ...process.env, OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_LIBRARY: join(home, 'Projects'),
      OPENFILM_SAVED: join(home, 'Saved'), OPENFILM_SKILLS: join(home, 'Skills'), OPENFILM_STUDIO_PORT: String(port),
      OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_BROWSER: '1', OPENFILM_API_URL: 'http://127.0.0.1:1', OPENFILM_COMMUNITY_STATS: 'http://127.0.0.1:1',
    },
    stdio: 'ignore', windowsHide: true,
  });
  const ended = new Promise((done) => supervisor.once('exit', (code) => done(code)));
  try {
    const first = await until(home, (run) => run.supervisor === supervisor.pid);
    assert.equal(first.origin, `http://127.0.0.1:${port}`);
    assert.notEqual(first.pid, supervisor.pid);

    /* the system ends it: it comes back, same address and key, a new process */
    process.kill(first.pid, 'SIGKILL');
    const again = await until(home, (run) => run.pid !== first.pid);
    assert.equal(again.origin, first.origin);
    assert.equal(again.key, first.key);
    assert.equal(again.supervisor, supervisor.pid);

    /* asked to quit (as a newer openfilm does): it stops, and so does its supervisor */
    /* A short read lock like the indexer's permits reading run.json but not deleting it. Without retrying,
       /api/quit said 200 and then the supervisor never exited on Windows. Only the test worker's file is held. */
    const file = join(home, 'run.json');
    if (process.platform === 'win32') {
      const reader = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; $file = [System.IO.File]::Open($env:OF_TEST_FILE, 'Open', 'Read', 'Read'); Write-Output ready; Start-Sleep -Milliseconds 400; $file.Dispose()"],
      { windowsHide: true, env: { ...process.env, OF_TEST_FILE: file }, stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise((resolve, reject) => {
        reader.once('error', reject);
        reader.stdout.once('data', resolve);
        reader.once('exit', () => reject(new Error('Could not hold the temporary run.json')));
      });
    }
    const res = await fetch(`${again.origin}/api/quit`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': again.key }, body: '{}' });
    assert.equal(res.status, 200);
    await res.text();
    assert.equal(await Promise.race([ended, delay(15_000, 'still running', { ref: false })]), 0);
    assert.equal(existsSync(file), false);
  } finally {
    if (supervisor.exitCode === null) supervisor.kill('SIGKILL');
    /* its Studio too, when the test failed before it quit: a killed supervisor leaves it running */
    try {
      const run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8'));
      if (run.supervisor === supervisor.pid && supervisor.exitCode === null) process.kill(run.pid, 'SIGKILL');
    } catch { /* gone */ }
    rmSync(home, { recursive: true, force: true });
  }
});

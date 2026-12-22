import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startStudio } from 'openfilm/server';
import { listProjects, studioKey } from 'openfilm/kernel/server/projects';
import { filmHtml } from './film-doc.mjs';

test('desktop agent checks never register scratch films, while a terminal still opens a new film (#780)', {
  timeout: 120000,
  skip: ['ffmpeg', 'ffprobe'].some((bin) => spawnSync(bin, ['-version'], { stdio: 'ignore' }).status !== 0),
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-agent-check-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'].map((key) => 'OPENFILM_' + key);
  const saved = names.map((key) => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  for (const key of names) process.env[key] = join(dir, key);
  const studio = await startStudio({ port: 0, key: studioKey(), openBrowser: () => {} });
  const cli = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
  const run = async (folder, agent, args) => {
    const cwd = join(dir, folder);
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
    writeFileSync(join(cwd, 'film.html'), filmHtml({ stage: { w: 320, h: 180 },
      tracks: [{ clips: [{ id: 'card', src: 'card.svg', time: [0, 1] }] }] }));
    await promisify(execFile)(process.execPath, [cli, 'film', ...args], {
      cwd, timeout: 45000,
      env: { ...process.env, OPENFILM_STUDIO_PORT: new URL(studio.origin).port, OPENFILM_AGENT: agent, OPENFILM_NO_BROWSER: '1' },
    });
    return cwd;
  };
  try {
    const looked = await run('ink-test', 'app:review', ['look', '0']);
    const rendered = await run('cross-check', 'app:review', ['render', '--workers', '1', '--out', 'result.mp4']);
    assert.ok(statSync(join(rendered, 'result.mp4')).size > 0);
    for (const scratch of [looked, rendered]) {
      assert.equal(existsSync(join(scratch, '.openfilm', 'opened')), false);
      assert.equal(existsSync(join(scratch, '.openfilm', 'id')), false);
      rmSync(scratch, { recursive: true, force: true });
    }
    assert.deepEqual(await listProjects({ listedOnly: true }), []);
    await run('My Film', '', ['look', '0']);
    assert.deepEqual((await listProjects({ listedOnly: true })).map((p) => p.name), ['My Film']);
  } finally { await studio.close(); }
});

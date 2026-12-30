import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startStudio } from 'openfilm/server';
import { listProjects, studioKey } from 'openfilm/kernel/server/projects';
import { filmHtml } from './film-doc.mjs';

test('film look --check validates the current timeline in place without opening Studio or requiring media (#887)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(dir, 'project');
  const cwd = join(project, 'timelines', 'Vertical');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(project, 'film.html'), '<section></section>');
  const cli = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
  const file = join(cwd, 'film.html');
  const check = (...options) => spawnSync(process.execPath, [cli, 'film', 'look', '--check', ...options], {
    cwd, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, OPENFILM_HOME: join(dir, 'home'), OPENFILM_NO_BROWSER: '1' },
  });
  const broken = [
    '<section>',
    '<audio id="music" src="song.wav" reverse></audio>',
    '<video id="shot" src="a.mp4" style="scale: 1.1; translate: 20px 0"></video>',
    '</section>',
  ].join('\n');
  writeFileSync(file, broken);
  const result = check();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /film\.html:2: <audio id="music">: reverse applies.*reversed audio file/);
  for (const prop of ['scale', 'translate']) {
    assert.ok(result.stdout.includes(`film.html:3: <video id="shot">: ${prop} would move`));
    assert.ok(result.stdout.includes(`put ${prop} in @keyframes`));
  }
  assert.equal(readFileSync(file, 'utf8'), broken);
  writeFileSync(file, Buffer.from([0xff, 0xfe]));
  assert.match(check().stdout, /UTF-8/);
  writeFileSync(file, '<section><img src="still.png#t=0,2" alt="\u0000"></section>');
  assert.match(check().stdout, /NUL bytes/);
  // A speed change can create an overlap even with an untrimmed next source.
  const cut = '<section><audio id="slow" src="a.wav#t=1,3" speed="0.5"></audio><audio id="next" src="b.wav" at="3"></audio></section>';
  writeFileSync(file, cut);
  const overlap = check();
  assert.equal(overlap.status, 1);
  assert.match(overlap.stdout, /next starts at 3s, before slow ends \(4s\)/);
  writeFileSync(file, cut.replace('at="3"', 'at="3.999"'));
  const partial = check();
  assert.equal(partial.status, 0);
  assert.match(partial.stdout, /sound × 2 · end depends on source durations/);
  writeFileSync(file, cut.replace('at="3"', 'at="4"').replace('b.wav', 'b.wav#t=1,5'));
  assert.match(check().stdout, /sound × 2 · explicit cut ends at 8s/);
  writeFileSync(file, '<section><audio id="x" src="a.wav#t=0,1"></audio><audio id="y" src="a.wav#t=1,2" at="2"></audio>' +
    '<audio id="z" src="a.wav#t=2,3" at="4" volume="0"></audio></section>');
  assert.match(check().stdout, /Recurring sound sources .*"a.wav" × 2/);
  const dissolve = `<section><iframe id="head" data-link="b" src="b.html#t=0,0.46" at="3.24" overrides='[{"fade":[0,0.46]}]'></iframe></section>
    <section><iframe id="a" src="a.html#t=0,3.7"></iframe><iframe id="rest" data-link="b" src="b.html#t=0,3.7" at="3.7"></iframe></section>`;
  writeFileSync(file, dissolve);
  const advice = check();
  assert.equal(advice.status, 0);
  assert.match(advice.stdout, /3\.7s .head → rest.*fades out.*replays/);
  assert.equal(readFileSync(file, 'utf8'), dissolve);
  writeFileSync(file, dissolve.replace('[0,0.46]', '[0.46,0]').replace('b.html#t=0,3.7', 'b.html#t=0.46,4.16'));
  assert.doesNotMatch(check().stdout, /Check the cut/);
  const good = '<section><img src="still.png#t=0,2"></img></section>';
  writeFileSync(file, good);
  const checked = check();
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /passed the format check/);
  assert.equal(check('--apply').status, 2);
  assert.equal(readFileSync(file, 'utf8'), good);
  assert.equal(existsSync(join(cwd, '.openfilm')), false);
  assert.equal(existsSync(join(project, '.openfilm')), false);
});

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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startStudio } from 'openfilm/server';
import { listProjects, studioKey } from 'openfilm/kernel/server/projects';
import { filmHtml } from './film-doc.mjs';
import { runFilmCommand } from './film-command.mjs';
import { vttTime } from './captions.mjs';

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

test('look --check counts the displayed cues and flags a missing separator in a nested edit', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-caption-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'timelines', 'Cut #2');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(root, 'film.html'), '<section></section>');
  const src = '../../subs #1.vtt';
  const html = filmHtml({ tracks: [
    { captions: { src }, clips: [] },
    { captions: { src: 'unused.vtt' }, hidden: true, clips: [] },
    { clips: [{ id: 'shot', src: 'video.mp4', time: [0, 100] }] },
  ] });
  writeFileSync(join(cwd, 'film.html'), html);
  const cli = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
  const check = () => spawnSync(process.execPath, [cli, 'film', 'look', '--check'], {
    cwd, encoding: 'utf8', timeout: 15000, env: { ...process.env, OPENFILM_HOME: join(root, 'home') },
  });
  const file = join(root, 'subs #1.vtt');
  const header = '\uFEFFWEBVTT\r\n\r\nREGION\r\nid:main\r\n\r\nSTYLE\r\n::cue { color: yellow; }\r\n\r\n';
  const cues = Array.from({ length: 98 }, (_, i) =>
    `${vttTime(i + 1)} --> ${vttTime(i + 2)} region:main align:center\r\nWord <${vttTime(i + 1.3)}>two`);
  const merged = header + cues.join('\r\n');
  writeFileSync(file, merged);
  const failed = check();
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stdout, /subs #1\.vtt:11: 98 timing lines but 1 cue parsed.*blank line/);
  assert.doesNotMatch(failed.stdout, /passed the format check/);
  assert.equal(readFileSync(file, 'utf8'), merged);
  writeFileSync(file, header + cues.join('\r\n\r\n'));
  const passed = check();
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /98 caption cues.*look 1\.5 50\.5 98\.5 --frames/);
  assert.doesNotMatch(passed.stdout, /unused\.vtt/);
  assert.equal(readFileSync(join(cwd, 'film.html'), 'utf8'), html);
});

test('look --check distinguishes caption files from media and checks local paths without fetching URLs', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-check-track-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const file = join(cwd, 'display.vtt');
  const check = (src, style = '') => {
    const html = filmHtml({ tracks: [
      { captions: { src, kind: 'subtitles' }, clips: [] },
      { clips: [{ id: 'clip', src: 'missing.mp4', time: [0, 2] }] },
    ] });
    writeFileSync(join(cwd, 'film.html'), html.replace('</head>', `<style>${style}</style></head>`));
    return runFilmCommand('look', [], { check: true }, { cwd });
  };
  assert.equal((await check('display.vtt')).ok, false);
  const remote = await check('https://example.invalid/track.vtt');
  assert.equal(remote.ok, true);
  assert.match(remote.lines.join(' '), /skipped/);
  writeFileSync(file, 'WEBVTT\n\nNOTE Made in Studio\n\nSTYLE\n::cue { color: yellow; }\n\n');
  const empty = await check('display.vtt');
  assert.equal(empty.ok, true);
  assert.match(empty.lines.join(' '), /0 caption cues.*No text/);
  for (const [body, message] of [
    [Buffer.from([255, 254]), /UTF-8/],
    ['not a track', /invalid caption times/],
    ['WEBVTT\nSTYLE\n::cue { color: yellow; }\n\n00:00.000 --> 00:01.000\nFirst', /display\.vtt:2:.*blank line.*STYLE/],
    ['WEBVTT\n\n00:02.000 --> 00:02.000\nEmpty interval', /display\.vtt:3:.*end after/],
    ['WEBVTT\n\nx --> y\nBad times', /display\.vtt:3:.*invalid/],
  ]) {
    writeFileSync(file, body);
    const bad = await check('display.vtt');
    assert.equal(bad.ok, false);
    assert.match(bad.lines.join(' '), message);
  }
  const text = 'WEBVTT\n\n00:01.000 --> 00:03.000\nFirst\n\n00:03.000 --> 00:04.000\nAfter the cut';
  writeFileSync(file, text);
  const result = await check('display.vtt', '::cue { color: yellow; }');
  assert.match(result.lines.join(' '), /look 1\.5 --frames/);
  assert.match(result.lines.join(' '), /::cue.*STYLE/);
  const ok = await check('display.vtt', '/* ::cue { color: yellow; } */');
  assert.equal(ok.ok, true);
  assert.doesNotMatch(ok.lines.join(' '), /::cue/);
  if (process.platform !== 'win32') {
    writeFileSync(join(root, 'outside.vtt'), text);
    symlinkSync(join(root, 'outside.vtt'), join(cwd, 'link.vtt'));
    assert.equal((await check('link.vtt')).ok, false);
  }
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

test('film look/render with noStudio skip Studio /api/health, /api/open, and /api/kept in CLI and MCP (#952)', {
  timeout: 120000,
  skip: ['ffmpeg', 'ffprobe'].some((bin) => spawnSync(bin, ['-version'], { stdio: 'ignore' }).status !== 0),
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-no-studio-'));
  const hit = [];
  const server = createServer((req, res) => {
    hit.push(`${req.method} ${req.url}`);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') res.end(JSON.stringify({ product: 'openfilm-studio', version: '0.0.0', home: '', pagesOrigin: 'http://127.0.0.1:1' }));
    else res.end(JSON.stringify({}));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const home = join(dir, 'home');
  const project = join(dir, 'film');
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(join(home, 'run.json'), JSON.stringify({ origin: `http://127.0.0.1:${port}`, pagesOrigin: 'http://127.0.0.1:1', key: 'k' }));
  writeFileSync(join(project, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
  writeFileSync(join(project, 'film.html'), filmHtml({ stage: { w: 320, h: 180 },
    tracks: [{ clips: [{ id: 'card', src: 'card.svg', time: [0, 1] }] }] }));
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  // The CLI and MCP both resolve relative media and output paths in the process's working directory.
  const cli = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
  const env = { ...process.env, OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_STUDIO_PORT: String(port),
    OPENFILM_NO_BROWSER: '1', OPENFILM_NO_UPDATE_CHECK: '1' };
  delete env.OPENFILM_AGENT;
  delete env.OPENFILM_HOST_NOTES;
  const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], { cwd: project, env, timeout: 45000 });
  const call = async (name, input) => {
    const request = run('mcp');
    request.child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }) + '\n');
    const reply = JSON.parse((await request).stdout);
    assert.equal(reply.error, undefined);
    assert.equal(reply.result.isError, false, reply.result.content[0].text);
    return reply.result.content;
  };
  const look = await run('film', 'look', '--no-studio', '0');
  assert.match(look.stdout, /0s\.(jpg|png)/);
  await run('film', 'render', '--no-studio', '--workers', '1', '--fps', '2', '--out', 'cli.mp4');
  assert.ok(statSync(join(project, 'cli.mp4')).size > 0);
  const pictures = await call('film_look', { target: ['0'], noStudio: true });
  assert.ok(pictures.some(item => item.type === 'image' && item.data.length > 0));
  await call('film_render', { workers: 1, fps: 2, out: 'mcp.mp4', noStudio: true });
  assert.ok(statSync(join(project, 'mcp.mp4')).size > 0);
  assert.equal(existsSync(join(project, '.openfilm', 'opened')), false);
  assert.equal(existsSync(join(project, '.openfilm', 'id')), false);
  assert.deepEqual(hit, []);

  // The same MCP host still asks for edit notes when the caller opts back in.
  await call('film_look', { check: true, noStudio: false });
  assert.ok(hit.some(line => line.startsWith('GET /api/kept?')));
});

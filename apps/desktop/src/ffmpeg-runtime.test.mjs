import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkFfmpeg, extractTarXz, fetchFfmpeg, ffmpegIn, ffmpegInstallation, ffmpegOnPath, followFfmpeg, probeFfmpeg, sourceNote, unzipEntry } from './ffmpeg-runtime.mjs';
import { zipFiles } from '../../../packages/openfilm/studio/server/zip.mjs';

/** A response whose body comes in one piece. */
const answer = (bytes) => new Response(new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), { headers: { 'content-length': String(bytes.length) } });

test('a build whose checksum is not the pinned one is not kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  const fetch = async () => answer(Buffer.from('not ffmpeg'));
  await assert.rejects(fetchFfmpeg(dir, { platform: 'darwin', arch: 'arm64', fetch }), /did not match its checksum/);
  assert.equal(ffmpegIn(dir, 'darwin'), false);
  await assert.rejects(fetchFfmpeg(dir, { platform: 'linux', arch: 'x64', fetch }), /did not match its checksum/);
  assert.equal(ffmpegIn(dir, 'linux'), false);
});

test('no build for a platform says so', async () => {
  await assert.rejects(fetchFfmpeg(mkdtempSync(join(tmpdir(), 'of-ffmpeg-')), { platform: 'freebsd', arch: 'x64' }), /no ffmpeg to download for freebsd-x64/);
});

test('a download that fails is tried again, three times in all', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  const asked = [];
  const fetch = async (url) => { asked.push(url.split('/').pop()); throw new TypeError('fetch failed'); };
  await assert.rejects(fetchFfmpeg(dir, { platform: 'win32', arch: 'x64', fetch }), /fetch failed/);
  assert.deepEqual(asked.filter((n) => n === 'ffmpeg-9.0.2-essentials_build.zip').length, 3, 'one archive, both programs in it');
  asked.length = 0;
  await assert.rejects(fetchFfmpeg(dir, { platform: 'linux', arch: 'x64', fetch }), /fetch failed/);
  assert.deepEqual(asked.filter((n) => n === 'ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1.tar.xz').length, 3, 'one Linux archive, both programs in it');
});

test('a download that stops coming is stopped and tried again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  let tries = 0;
  const fetch = async (url, { signal }) => {
    if (url.endsWith('ffmpeg-osx-x64')) tries++;
    /* fetch ends a body whose request is aborted with an error */
    return new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); } }));
  };
  await assert.rejects(fetchFfmpeg(dir, { platform: 'darwin', arch: 'x64', fetch, stallMs: 50 }), /stalled/);
  assert.equal(tries, 3);
});

test('the installer\'s copy has FFmpeg\'s license and where its source is', async () => {
  /* the programs themselves are the pinned builds: a stand-in with the pinned checksum is not to be had, so this
     checks the license files only, with the programs already there */
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  writeFileSync(join(dir, 'ffmpeg'), '');
  writeFileSync(join(dir, 'ffprobe'), '');
  const fetch = async () => assert.fail('license installation should work offline');
  await fetchFfmpeg(dir, { platform: 'darwin', arch: 'arm64', license: true, fetch });
  assert.deepEqual(readFileSync(join(dir, 'LICENSE')), readFileSync(new URL('./ffmpeg-GPLv3.txt', import.meta.url)));
  assert.equal(readFileSync(join(dir, 'SOURCE'), 'utf8'), sourceNote('darwin-arm64'));
});

test('FFmpeg notes identify original files and fixed sources, with browsable release URLs', () => {
  for (const key of ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64']) {
    const note = sourceNote(key);
    assert.match(note, /Upstream release: https:\/\/github\.com\/[^\s]+\/releases\/tag\//);
    assert.match(note, /FFmpeg source: https:\/\/github\.com\/FFmpeg\/FFmpeg\/archive\/[a-f0-9]{40}\.tar\.gz/);
    for (const line of note.split('\n').filter(l => l.includes('/releases/download/'))) {
      assert.match(line, /^[a-f0-9]{64}  https:\/\/github\.com\/\S+\/releases\/download\/[^/]+\/[^/]+$/);
    }
    assert.equal((note.match(/^[a-f0-9]{64}  /gm) ?? []).length, key.startsWith('darwin') ? 2 : 1);
    if (!key.startsWith('win')) assert.match(note, /Build scripts.*\/archive\/[a-f0-9]{40}\.tar\.gz/);
  }
  const linux = sourceNote('linux-x64');
  assert.match(linux, /^FFmpeg n8\.1\.3-1018-g945159fc5b, BtbN's static GPL build/);
  assert.match(linux, /FFmpeg-Builds\/FFmpeg-Builds\/releases\/tag\/autobuild-2026-11-30-12-45/);
  assert.match(linux, /945159fc5ba05803b630b64bfe62ace6d50b85ad/);
  assert.doesNotMatch(linux, /ffmpeg\.org\/releases/, 'not the release tarball it was not built from');
  assert.match(sourceNote('darwin-arm64'), /ffmpeg-8\.1\.2\.tar\.xz/);
  assert.match(sourceNote('win32-x64'), /946fcce07b6dcd0331c8cc609192aeff5e1924f8/);
  assert.throws(() => sourceNote('win32-arm64'), /Unknown FFmpeg target/);
});

test('a program comes out of a zip as it went in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-'));
  const program = Buffer.from('MZ'.repeat(5000));
  await zipFiles(join(dir, 'build.zip'), [{ name: 'build/LICENSE', data: Buffer.from('license') }, { name: 'build/bin/ffmpeg.exe', data: program }]);
  const zip = readFileSync(join(dir, 'build.zip'));
  assert.deepEqual(unzipEntry(zip, 'build/bin/ffmpeg.exe'), program);
  assert.equal(unzipEntry(zip, 'build/LICENSE').toString(), 'license');
  assert.throws(() => unzipEntry(zip, 'build/bin/ffprobe.exe'), /has no build\/bin\/ffprobe\.exe/);
  assert.throws(() => unzipEntry(Buffer.from('not a zip'), 'x'), /not a zip/);
});

test('requested files come out of a tar.xz archive once', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ffmpeg-tar-'));
  mkdirSync(join(dir, 'pkg', 'bin'), { recursive: true });
  const program = Buffer.from('#!/bin/sh\necho ffmpeg\n');
  writeFileSync(join(dir, 'pkg', 'LICENSE.txt'), 'GPLv3 license');
  writeFileSync(join(dir, 'pkg', 'bin', 'ffmpeg'), program);
  const archive = execFileSync('tar', ['-cJf', '-', '-C', dir, 'pkg']);
  const extracted = extractTarXz(archive, ['pkg/LICENSE.txt', 'pkg/bin/ffmpeg']);
  assert.equal(extracted.get('pkg/LICENSE.txt')?.toString(), 'GPLv3 license');
  assert.deepEqual(extracted.get('pkg/bin/ffmpeg'), program);
  assert.throws(() => extractTarXz(archive, ['pkg/bin/missing']), /has no/);
  assert.throws(() => extractTarXz(Buffer.from('not a tar'), ['pkg/LICENSE.txt']), /tar\.xz/);
});

test('installation signals completion and preserves the download error for late or current waiters', async () => {
  const setup = ffmpegInstallation();
  const signal = new AbortController().signal;
  const cancelled = new AbortController();
  const stopped = setup.wait(cancelled.signal);
  const ready = setup.wait(signal);
  cancelled.abort();
  await assert.rejects(stopped, { name: 'AbortError' });
  setup.finish(null);
  await ready;
  await setup.wait(signal);
  await assert.rejects(setup.wait(cancelled.signal), { name: 'AbortError' });

  const failed = ffmpegInstallation();
  const waiting = failed.wait(signal);
  failed.finish('ffprobe did not match its checksum');
  await assert.rejects(waiting, { message: 'ffprobe did not match its checksum' });
  await assert.rejects(failed.wait(signal), { message: 'ffprobe did not match its checksum' });
});

test('both startup probes run together and a hung tool is stopped at the deadline', async () => {
  const started = [], killed = [];
  const spawnImpl = (bin, args, options) => {
    started.push(bin);
    assert.deepEqual(args, ['-version']);
    assert.equal(options.windowsHide, true);
    const child = new EventEmitter();
    child.kill = signal => { killed.push([bin, signal]); };
    if (bin === 'ffmpeg') queueMicrotask(() => child.emit('exit', 0));
    return child;
  };
  const probing = probeFfmpeg('fixture', { spawnImpl, timeoutMs: 20 });
  assert.deepEqual(started, ['ffmpeg', 'ffprobe']);
  assert.equal(await probing, false);
  assert.deepEqual(killed, [['ffprobe', 'SIGKILL']]);
});

test('synchronous spawn errors do not reject a startup probe', async () => {
  assert.equal(await probeFfmpeg('fixture', { spawnImpl: () => { throw new Error('invalid application'); } }), false);
});

test('missing tools fail the asynchronous startup check without rejecting it', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-missing-tools-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(await probeFfmpeg(dir), false);
});

test('a tool that exists but exits unsuccessfully is unavailable', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-probe-exit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const binary = (name, code) => writeFileSync(join(dir, name), '#!/bin/sh\nexit ' + code + '\n', { mode: 0o755 });
  binary('ffmpeg', 0);
  binary('ffprobe', 1);
  assert.equal(ffmpegOnPath(dir), false);
  assert.equal(await probeFfmpeg(dir), false);
  binary('ffprobe', 0);
  assert.equal(ffmpegOnPath(dir), true);
  assert.equal(await probeFfmpeg(dir), true);
  binary('ffmpeg', 1);
  assert.equal(ffmpegOnPath(dir), false);
  assert.equal(await probeFfmpeg(dir), false);
});

test('a check says which program did not run and why', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-check-why-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(await checkFfmpeg(dir), { found: false, why: 'ffmpeg: ENOENT, ffprobe: ENOENT' });
  writeFileSync(join(dir, 'ffmpeg'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(dir, 'ffprobe'), '#!/bin/sh\nexit 3\n', { mode: 0o755 });
  assert.deepEqual(await checkFfmpeg(dir), { found: false, why: 'ffprobe: exit 3' });
});

test('an answer that came while this process was held up past the deadline still counts', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-check-held-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['ffmpeg', 'ffprobe']) writeFileSync(join(dir, name), `#!/bin/sh\n: > '${dir}/${name}.ran'\nexit 0\n`, { mode: 0o755 });
  const checking = checkFfmpeg(dir, { timeoutMs: 100 });
  /* both programs end while nothing here can hear them */
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  for (let n = 0; n < 200 && !['ffmpeg', 'ffprobe'].every((name) => existsSync(join(dir, `${name}.ran`))); n++) pause(50);
  pause(500);
  assert.deepEqual(await checking, { found: true });
});

test('a slow program is not said to be missing before its deadline', async () => {
  const children = [];
  const spawnImpl = () => { const child = new EventEmitter(); child.kill = () => {}; children.push(child); return child; };
  const told = [];
  const following = followFfmpeg('fixture', (answer) => told.push(answer), { check: (path) => checkFfmpeg(path, { spawnImpl }) });
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.deepEqual(told, []);
  for (const child of children) child.emit('exit', 0, null);
  await following;
  assert.deepEqual(told, [{ found: true }]);
});

test('a check that failed is made again until one is good, then no more', async t => {
  const answers = [{ found: false, why: 'ffmpeg: EACCES' }, { found: true }, { found: true }];
  const told = [];
  // The retry timer is unref'ed so it cannot keep a quitting app alive. In
  // this test there is no Electron window to keep Node 22 running until then.
  const deadline = new Promise((_, reject) => {
    const timer = setTimeout(() => reject(Error('FFmpeg retry did not finish')), 5000);
    t.after(() => clearTimeout(timer));
  });
  await Promise.race([
    followFfmpeg('fixture', (answer) => told.push(answer), { waits: [1, 1, 1], check: async () => answers.shift() }),
    deadline,
  ]);
  assert.deepEqual(told, [{ found: false, why: 'ffmpeg: EACCES' }, { found: true }]);
  assert.equal(answers.length, 1);
});

test('a Studio that is stopping hears no answer', async () => {
  const told = [];
  let stopping = false;
  await followFfmpeg('fixture', (answer) => told.push(answer), {
    stopped: () => stopping, waits: [1], check: async () => { stopping = true; return { found: false, why: 'ffmpeg: SIGTERM' }; },
  });
  assert.deepEqual(told, []);
});

test('only a new request after an installation failure checks for a manual repair', async () => {
  let probes = 0;
  let repaired = false;
  const setup = ffmpegInstallation(() => { probes++; return repaired; });
  const signal = new AbortController().signal;
  const current = setup.wait(signal);
  setup.finish('the download stalled');
  await assert.rejects(current, { message: 'the download stalled' });
  assert.equal(probes, 0);
  await assert.rejects(setup.wait(signal), { message: 'the download stalled' });
  assert.equal(probes, 1);
  repaired = true;
  await setup.wait(signal);
  await setup.wait(signal);
  assert.equal(probes, 2);
});

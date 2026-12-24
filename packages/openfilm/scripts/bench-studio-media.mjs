// Compare Studio's filesystem and thumbnail paths against another installed checkout.
// Node 24+, FFmpeg and ffprobe. Each timed run uses a fresh process on the same temporary files.
// node packages/openfilm/scripts/bench-studio-media.mjs <baseline-checkout> [files=5000] [rounds=3]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(import.meta.url);
const here = fileURLToPath(new URL('../../../', import.meta.url));
const [, , base, files = '5000', rounds = '3'] = process.argv;
const windowsHide = true;
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { windowsHide });
const folder = (...parts) => { const dir = join(...parts); mkdirSync(dir, { recursive: true }); return dir; };
const records = 40;
const entries = 5000;
const names = root => ({
  project: join(root, 'project'), aliases: join(root, 'aliases'), copies: join(root, 'copies'),
  media: join(root, 'media'), index: join(root, 'records'),
});

function prepare(root, count) {
  const { project, aliases, copies, media, index } = names(root);
  for (let i = 0; i < count; i++) {
    const dir = folder(project, 'assets', 'card-' + Math.floor(i / 100));
    writeFileSync(join(dir, 'camera-' + i + '.mp4'), 'clip');
  }
  const refs = Array.from({ length: count }, (_, i) => ({
    name: 'assets/link-' + i, to: join(root, 'disk', String(i)), added: 1, directory: true,
  }));
  writeFileSync(join(folder(aliases, '.openfilm'), 'media-links.json'), JSON.stringify(refs));
  folder(copies);
  for (let i = 0; i < count / 2; i++) {
    writeFileSync(join(copies, i + '.mp4'), 'data');
    writeFileSync(join(copies, i + '.mp4.used'), '');
  }
  folder(index);
  const body = JSON.stringify({ version: 1, files: Object.fromEntries(Array.from({ length: entries }, (_, i) =>
    ['assets/day-1/camera-' + i + '.mp4', { fp: 'f1-' + i.toString(16).padStart(32, '0'), kind: 'video', mtime: 1700000000000, size: 4096 }])) });
  for (let i = 0; i < records; i++) writeFileSync(join(index, String(i)), body);
  folder(media, 'assets');
  const sample = join(media, 'assets/clip.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:s=64x36:d=2:r=30', '-c:v', 'libx264', '-threads', '1', '-g', '1', '-preset', 'ultrafast', sample);
  ffmpeg('-stream_loop', '1799', '-i', sample, '-c', 'copy', join(media, 'long.mp4'));
}

async function measure(checkout, root, count) {
  const { project, aliases, copies, media, index } = names(root);
  process.env.OPENFILM_HOME = process.env.OPENFILM_SHARED_HOME = join(root, 'studio');
  process.env.OPENFILM_LIBRARY = join(root, 'projects');
  process.env.OPENFILM_SAVED = join(project, 'assets');
  const load = name => import(pathToFileURL(join(checkout, 'packages/openfilm', name + '.mjs')).href);
  const { listFiles } = await load('studio/server/files');
  const { listLibrary } = await load('studio/server/saved');
  const { mediaReference } = await load('src/media-links');
  const { soundsOfVideoFiles, poster, stripKeys, keyTimes } = await load('studio/server/derived');
  const { sweepCopies } = await load('src/cache-sweep');
  const { readRecord } = await load('studio/server/media-index');
  const result = {};
  const digest = createHash('sha256');
  const time = async (name, fn) => {
    global.gc();
    const at = performance.now();
    const value = await fn();
    result[name] = +(performance.now() - at).toFixed(2);
    digest.update(JSON.stringify(value));
    return value;
  };
  const listing = await time('projectMs', () => listFiles(project));
  assert.equal(listing.files.length, count);
  await time('uncachedFactsMs', () => soundsOfVideoFiles(project, listing));
  const library = await time('libraryMs', () => listLibrary({ recursive: true }));
  assert.equal(library.files.length, count);
  const links = await time('aliasMs', () => Array.from({ length: count }, (_, i) =>
    mediaReference(aliases, join(aliases, 'assets/link-' + i, 'part.mp4'))?.entry.name));
  assert.equal(links.filter(Boolean).length, count);
  await time('sweepMs', () => sweepCopies(copies, { copy: /^\d+\.mp4$/ }, { force: true }));
  const rel = 'assets/clip.mp4';
  await poster(media, rel);
  await time('cached500PostersMs', async () => {
    const hash = createHash('sha256');
    for (let i = 0; i < 500; i++) hash.update(await poster(media, rel));
    return hash.digest('hex');
  });
  const long = join(media, 'long.mp4');
  await time('oneHourStripSelectionMs', async () => {
    const step = 3600 / 120 * 0.9, most = 132;
    if (stripKeys) return stripKeys(long, step, most);
    // Original selection in makeStrip, excluding the subsequent thumbnail decode.
    const at = await keyTimes(long);
    const picked = [];
    let last = -Infinity;
    at.forEach((t, i) => { if (picked.length < most && t - last >= step) { picked.push(i); last = t; } });
    return { picked, times: picked.map(i => Math.max(0, Math.round(at[i] * 1000))) };
  });
  global.gc();
  const heap = process.memoryUsage().heapUsed;
  await time('indexMs', () => Array.from({ length: records }, (_, i) => Object.keys(readRecord(join(index, String(i))).files).length));
  global.gc();
  result.retainedHeapMiB = +((process.memoryUsage().heapUsed - heap) / 2 ** 20).toFixed(2);
  result.digest = digest.digest('hex');
  return result;
}

if (base === '--child') {
  process.stdout.write(JSON.stringify(await measure(files, rounds, Number(process.argv[5]))));
} else {
  assert.ok(base && Number.isSafeInteger(+files) && +files > 0 && Number.isSafeInteger(+rounds) && +rounds > 0,
    'Expected a baseline checkout and optional positive file and round counts');
  const root = mkdtempSync(join(tmpdir(), 'studio-media-'));
  try {
    prepare(root, +files);
    const runs = { before: [], after: [] };
    let digest;
    for (let i = 0; i < +rounds; i++) {
      for (const version of i % 2 ? ['after', 'before'] : ['before', 'after']) {
        const checkout = version === 'before' ? resolve(base) : here;
        const run = JSON.parse(execFileSync(process.execPath, ['--expose-gc', script, '--child', checkout, root, files], { windowsHide, encoding: 'utf8' }));
        digest ??= run.digest;
        assert.equal(run.digest, digest, 'listings, aliases, posters, strip selection and record counts must agree');
        delete run.digest;
        runs[version].push(run);
        console.log(version, JSON.stringify(run));
      }
    }
    const median = a => { a.sort((a, b) => a - b); return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2; };
    console.table(Object.fromEntries(Object.entries(runs).map(([name, values]) => [name, Object.fromEntries(
      Object.keys(values[0]).map(key => [key, median(values.map(v => v[key]))]))])));
    console.log('Matched', digest);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 4 }); }
}

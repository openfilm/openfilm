// Compare concurrent Studio poster requests on identical local inputs.
// Node 24+, FFmpeg and FFprobe. Run from a checkout containing the baseline commit:
// node packages/openfilm/scripts/bench-derived.mjs <baseline-commit> <movie> [movie...]
import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , revision, ...sources] = process.argv;
if (!/^[a-f0-9]{7,40}$/i.test(revision) || !sources.length)
  throw Error('Expected a baseline commit hash and one or more source videos');
const moduleURL = new URL('../studio/server/derived.mjs', import.meta.url);
const ref = new URL('?baseline', moduleURL);
const old = execFileSync('git', ['show', revision + ':packages/openfilm/studio/server/derived.mjs'],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', windowsHide: true });
const hook = registerHooks({ load(url, context, next) {
  if (url === ref.href) return { format: 'module', source: old, shortCircuit: true };
  return next(url, context);
} });
const before = await import(ref.href);
hook.deregister();
const after = await import(moduleURL.href);
const dir = mkdtempSync(join(tmpdir(), 'openfilm-posters-'));
const execFile = childProcess.execFile;
let processes = 0;
childProcess.execFile = (name, args, ...opts) => {
  if (name === 'ffmpeg' && args.includes('image2pipe')) processes++;
  return execFile(name, args, ...opts);
};
syncBuiltinESMExports();
try {
  const videos = sources.map((file, i) => {
    const name = 'assets/video-' + i + extname(file);
    const target = join(dir, name);
    mkdirSync(join(dir, 'assets'), { recursive: true });
    copyFileSync(file, target);
    return name;
  });
  // Probe outside the timed loop. Each sample starts with no poster on disk.
  for (const file of videos) await before.probe(dir, file);
  const hash = (picture) => createHash('sha256').update(picture).digest('hex');
  const runs = [];
  let checked;
  for (let i = 0; i < 3; i++) {
    for (const api of i % 2 ? [after, before] : [before, after]) {
      rmSync(join(dir, '.openfilm', 'cache', 'posters'), { recursive: true, force: true });
      const groups = [];
      processes = 0;
      const start = performance.now();
      // Process distinct sources serially. For each, model three clients asking
      // for its poster before any of the three has received the picture.
      for (const file of videos) groups.push(await Promise.all(Array.from({ length: 3 }, () => api.poster(dir, file))));
      const ms = +(performance.now() - start).toFixed(2);
      const hashes = groups.map(pictures => {
        assert.ok(pictures[0].length);
        for (const copy of pictures.slice(1)) assert.deepEqual(copy, pictures[0]);
        return hash(pictures[0]);
      });
      if (checked) assert.deepEqual(hashes, checked);
      checked = hashes;
      runs.push({ version: api === before ? 'before' : 'after', processes, ms });
    }
  }
  const median = version => runs.filter(r => r.version === version).map(r => r.ms).sort((a, b) => a - b)[1];
  console.log(JSON.stringify({ revision, sources: videos.length, clients: 3, runs, medianMs: { before: median('before'), after: median('after') }, identical: true }, null, 2));
} finally {
  childProcess.execFile = execFile;
  syncBuiltinESMExports();
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Measure desktop startup with a fresh Node process and an empty temporary home each time.
 *   node apps/desktop/bench/startup.mjs [--base <other checkout>] [--runs 5] [--ffmpeg <bin directory>]
 * Both checkouts need their normal dependencies. This times two stages separately.
 * On Windows, add --window and --ffmpeg to measure Electron up to win.show()
 * instead. No visible UI, update checks or downloads.
 */
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const script = fileURLToPath(import.meta.url);
const { values: { base, runs, probe, ffmpeg, window } } = parseArgs({ options: {
  window: { type: 'boolean' },
  base: { type: 'string' }, runs: { type: 'string', default: '5' }, probe: { type: 'string' }, ffmpeg: { type: 'string' },
} });

async function measure(stage) {
  const main = pathToFileURL(resolve('src/main.mjs')).href;
  const studio = pathToFileURL(resolve('src/studio-process.mjs')).href;
  const sourceDir = new URL('.', main).href;
  if (ffmpeg) process.env.PATH = [ffmpeg, process.env.PATH].join(delimiter);
  let modules = 0;
  registerHooks({
    load(url, context, next) {
      const result = next(url, context);
      modules++;
      if (stage !== 'main' || result.format !== 'module' || !url.startsWith(sourceDir)) return result;
      /* Evaluate the main process's static imports only. No window or OS integration.
         Electron's native named imports are unused by the imported modules at this point. */
      let source = result.source.toString();
      if (url === main) {
        const end = source.indexOf('\nconst here = ');
        if (end < 0) throw new Error('Check the end of main.mjs imports');
        source = source.slice(0, end);
      }
      return { ...result, source: source.replace(/^import .* from 'electron';$/gm, '') };
    },
  });
  const measureNow = () => {
    const ms = Math.round(performance.now() - start);
    const rssMiB = Math.round((process.memoryUsage().rss - rss) / 2 ** 20 * 10) / 10;
    return { ms, modules, rssMiB };
  };
  const report = result => {
    writeSync(1, JSON.stringify(result) + '\n');
    process.exit(0);
  };
  /* Run Studio's real utility entrypoint. Optionally time its FFmpeg check
     separately after ready. Always stop before the headless browser probe. */
  let ready, readyAt;
  process.parentPort = Object.assign(new EventEmitter(), {
    postMessage(message) {
      if (message.type === 'secrets:read') this.emit('message', { data: { type: 'secrets' } });
      if (message.type === 'failed') throw new Error(message.message);
      if (message.type === 'ready') {
        ready = measureNow();
        if (!ffmpeg) report(ready);
        readyAt = performance.now();
      }
      if (message.type === 'ffmpeg') {
        if (!message.found) throw new Error('FFmpeg or FFprobe could not run');
        report({ ...ready, ffmpegMs: Math.round(performance.now() - readyAt) });
      }
    },
  });
  const rss = process.memoryUsage().rss;
  const start = performance.now();
  if (stage === 'main') {
    await import(main);
    report(measureNow());
  } else await import(studio);
}

function hiddenWindow(root, folder) {
  const desktop = join(root, 'apps/desktop');
  const electron = createRequire(join(desktop, 'package.json'))('electron');
  const system = process.env.SystemRoot;
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'openfilm-startup', version: '1.0.0', main: 'probe.mjs' }));
  copyFileSync(new URL('./startup-window.mjs', import.meta.url), join(folder, 'probe.mjs'));
  execFileSync(electron, [folder, '--user-data-dir=' + join(folder, 'data'), '--disable-background-networking',
    '--disable-component-update', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'], {
    cwd: folder, timeout: 30_000, windowsHide: true, env: {
      SystemRoot: system, WINDIR: system, PATH: [resolve(ffmpeg), join(system, 'System32')].join(delimiter),
      HOME: folder, USERPROFILE: folder, TEMP: folder, TMP: folder, APPDATA: folder, LOCALAPPDATA: folder,
      OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: folder, OPENFILM_BENCH_APP: desktop,
      OPENFILM_HOME: join(folder, 'home'), OPENFILM_LIBRARY: join(folder, 'projects'),
    },
  });
  return JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'));
}

function sample(root, stage) {
  const folder = mkdtempSync(join(tmpdir(), 'openfilm-startup-'));
  try {
    for (const sub of ['home', 'projects', 'data']) mkdirSync(join(folder, sub));
    if (stage === 'window') return hiddenWindow(root, folder);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('OPENFILM_')));
    const args = [script, '--probe', stage];
    if (stage === 'studio' && ffmpeg) args.push('--ffmpeg', resolve(ffmpeg));
    const out = execFileSync(process.execPath, args, {
      cwd: join(root, 'apps/desktop'), timeout: 30_000, encoding: 'utf8', windowsHide: true,
      env: {
        ...env, HOME: folder, USERPROFILE: folder, APPDATA: folder, LOCALAPPDATA: folder,
        OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: folder, OPENFILM_STUDIO_PORT: '0',
        OPENFILM_HOME: join(folder, 'home'), OPENFILM_LIBRARY: join(folder, 'projects'),
      },
    });
    return JSON.parse(out.trim().split('\n').at(-1));
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (probe) {
  if (process.env.OPENFILM_DESKTOP_FLAVOR !== 'bench' || !process.env.OPENFILM_BENCH_DIR ||
      !process.env.OPENFILM_HOME || !process.env.OPENFILM_LIBRARY || !['main', 'studio'].includes(probe)) {
    throw new Error('Run the benchmark without --probe to create an isolated home');
  }
  await measure(probe);
} else {
  const count = Number(runs);
  if (window && (process.platform !== 'win32' || !ffmpeg)) throw new Error('--window requires Windows and --ffmpeg');
  if (ffmpeg && !['ffmpeg', 'ffprobe'].every(name => existsSync(join(ffmpeg, name + (process.platform === 'win32' ? '.exe' : ''))))) {
    throw new Error('--ffmpeg must contain both ffmpeg and ffprobe');
  }
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Use a positive integer for --runs');
  const current = fileURLToPath(new URL('../../../', import.meta.url));
  const roots = base ? [resolve(base), current] : [current];
  const results = [];
  for (const stage of window ? ['window'] : ['main', 'studio']) {
    const samples = new Map(roots.map((root) => [root, []]));
    for (let i = 0; i < count; i++) {
      const order = i % 2 ? [...roots].reverse() : roots;
      for (const root of order) samples.get(root).push(sample(root, stage));
    }
    for (const [root, trials] of samples) {
      const median = (key) => {
        const sorted = trials.map(t => t[key]).sort((a, b) => a - b);
        return (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
      };
      const medians = Object.fromEntries(Object.keys(trials[0]).map(key => [key, median(key)]));
      results.push({ stage, version: root === current ? 'current' : 'base', ...medians, trials });
    }
  }
  console.log(JSON.stringify({ node: process.version, platform: process.platform, results }, null, 2));
}

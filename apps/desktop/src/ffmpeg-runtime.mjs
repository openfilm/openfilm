/**
 * ffmpeg and ffprobe: Studio and `openfilm` need them for video pictures, sound and every export. The installer brings
 * its own (scripts/release.mjs puts them in the app's resources, `runtime/ffmpeg`, with their license), so the app
 * works without a download. A build without them (from source) downloads them once into its data folder when the
 * computer has none on its PATH. Static builds (GPL-3.0, as published), each checked against the sha256 pinned here:
 * on a Mac the Shaka project's (both programs as they are), on Linux x64 BtbN's static GPL build (a tar.xz, the two
 * programs and LICENSE.txt taken out of it; it includes zlib/PNG codecs and NVENC, which Shaka's Alpine build omits),
 * on Windows gyan.dev's essentials build (a zip, the two programs taken out of it; it has NVIDIA's, Intel's and AMD's
 * encoders, which the Shaka build for Windows lacks).
 * FFmpeg 6 wrote ProRes 4444 whose alpha Apple's decoder reads as opaque (editors showed rendered pages black); 8.1
 * and later write it right. The folder is on the PATH Studio and the agents get from the start, so they find the
 * programs the moment they land, without a restart.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { inflateRawSync } from 'node:zlib';

const SHAKA = 'https://github.com/shaka-project/static-ffmpeg-binaries/releases/download/n8.1.2-1';
const BTBN = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45';
const GYAN = 'https://github.com/GyanD/codexffmpeg/releases/download/9.0.2';
// The release archives include GPLv3 on Windows and Linux. The standalone
// Mac downloads do not. All three match this copy of FFmpeg's COPYING.GPLv3.
const SHAKA_SCRIPTS = 'https://github.com/shaka-project/static-ffmpeg-binaries';
const SHAKA_REVISION = '88caac417541f3bb678fa6670cb73f2d74c7aaf9';
const BTBN_SCRIPTS = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds';
const BTBN_REVISION = 'c749f2e6531ef8ff4b83c5babe7af739d5243aa6';
const MAC_SOURCE = {
  version: '8.1.2',
  commit: '38b88335f99e76ed89ff3c93f877fdefce736c13',
  by: "the Shaka project's static build n8.1.2-1",
  release: SHAKA,
  buildInfo: [
    `Build scripts: ${SHAKA_SCRIPTS}/archive/${SHAKA_REVISION}.tar.gz`,
    `Dependency versions: ${SHAKA_SCRIPTS}/blob/${SHAKA_REVISION}/versions.txt`,
    `Source locations and build options: ${SHAKA_SCRIPTS}/tree/${SHAKA_REVISION}/build-scripts`,
  ],
};

/**
 * The pinned builds: the FFmpeg version each is (as `ffmpeg -version` says), whose source goes beside it for its GPL,
 * and where each program comes from with its sha256: a file of its own, or (`zip` / `tarXz`) entries of one archive.
 */
const BUILDS = Object.freeze({
  'darwin-arm64': {
    ...MAC_SOURCE,
    ffmpeg: { url: `${SHAKA}/ffmpeg-osx-arm64`, sha256: 'e7b9fcd97f95f333512d6e8b8ac24d9dbc08f189f36047695499bd7b57214b22' },
    ffprobe: { url: `${SHAKA}/ffprobe-osx-arm64`, sha256: 'ded4c698b8ff38d0bc1fd30fcc5e768dc46f58bc15a8dfd61f98615ba49cde5c' },
  },
  'darwin-x64': {
    ...MAC_SOURCE,
    ffmpeg: { url: `${SHAKA}/ffmpeg-osx-x64`, sha256: '62c87854d851f202fc4a29bdda0fe7b6ebcddd37b863482ce1bdc81151b03fe4' },
    ffprobe: { url: `${SHAKA}/ffprobe-osx-x64`, sha256: 'd530823f480a3c7eb6334f18a00197d1e9f1070e86172b9aa89c4bf4022bd879' },
  },
  'linux-x64': {
    version: '8.1.3',
    /* not the 8.1.3 release: a build of FFmpeg's git, as `ffmpeg -version` says, so its source is that commit */
    shown: 'n8.1.3-1018-g945159fc5b',
    commit: '945159fc5ba05803b630b64bfe62ace6d50b85ad',
    by: "BtbN's static GPL build autobuild-2026-11-30-12-45",
    release: BTBN,
    buildInfo: [
      `Build scripts and patches: ${BTBN_SCRIPTS}/archive/${BTBN_REVISION}.tar.gz`,
      `Library versions and source locations: ${BTBN_SCRIPTS}/tree/${BTBN_REVISION}/scripts.d`,
      'Target: linux64 gpl 8.1. Use the FFmpeg commit above instead of the moving release/8.1 branch.',
    ],
    tarXz: {
      url: `${BTBN}/ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1.tar.xz`,
      sha256: '3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da',
      folder: 'ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1',
    },
  },
  'win32-x64': {
    version: '9.0.2',
    commit: '946fcce07b6dcd0331c8cc609192aeff5e1924f8',
    by: "gyan.dev's essentials build 9.0.2",
    release: GYAN,
    buildInfo: [
      'See the accompanying upstream README for the included libraries.',
      'The Gyan release links the FFmpeg commit but does not include a complete build recipe.',
    ],
    zip: { url: `${GYAN}/ffmpeg-9.0.2-essentials_build.zip`, sha256: '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba', folder: 'ffmpeg-9.0.2-essentials_build' },
  },
});

/** A download that brings nothing for this long has stalled: it is stopped and tried again. */
const STALL_MS = 30_000;
const TRIES = 3;

const exe = (name, platform = process.platform) => (platform === 'win32' ? `${name}.exe` : name);

/** The folder the downloaded programs go in (on the PATH of Studio and the agents, whether they are there yet or not). */
export const ffmpegDir = (dataDir, platform = process.platform, arch = process.arch) => join(dataDir, 'runtime', `ffmpeg-${BUILDS[`${platform}-${arch}`]?.version ?? 'none'}`);

/** Whether a folder holds both programs (the installer's, or a download that finished). */
export const ffmpegIn = (dir, platform = process.platform) => ['ffmpeg', 'ffprobe'].every((n) => existsSync(join(dir, exe(n, platform))));

/* A wrapper on the user's PATH can hang even when asked only for its version. */
const PROBE_TIMEOUT_MS = 5000;
/* Windows' virus scanner reads a new program through (100 MB each here) before its first start, right after an
   installation or an update: slow is not missing, so nothing is said while a program is still starting. */
const PATIENT_TIMEOUT_MS = 60_000;

/** Whether both programs run from this PATH. */
export function ffmpegOnPath(path) {
  return ['ffmpeg', 'ffprobe'].every((bin) => {
    try {
      const r = spawnSync(bin, ['-version'], {
        stdio: 'ignore', env: { ...process.env, PATH: path }, windowsHide: true,
        timeout: PROBE_TIMEOUT_MS, killSignal: 'SIGKILL',
      });
      return !r.error && r.status === 0;
    } catch { return false; }
  });
}

/**
 * @typedef {{ found: true } | { found: false, why: string }} FfmpegAnswer
 * `why`: what each program that did not run said, for the log ("ffprobe: exit 1").
 */

/**
 * Run both programs once, together, without holding this process up, and say why when one does not run. A program
 * that has not answered by `timeoutMs` is stopped.
 * @param {string} path @param {{ spawnImpl?: typeof spawn, timeoutMs?: number }} [options] @returns {Promise<FfmpegAnswer>}
 */
export async function checkFfmpeg(path, { spawnImpl = spawn, timeoutMs = PATIENT_TIMEOUT_MS } = {}) {
  const env = { ...process.env, PATH: path };
  const failures = await Promise.all(['ffmpeg', 'ffprobe'].map((bin) => new Promise((resolve) => {
    let child;
    try { child = spawnImpl(bin, ['-version'], { stdio: 'ignore', windowsHide: true, env }); }
    catch (error) { resolve(`${bin}: ${error?.code ?? error?.message ?? error}`); return; }
    const timer = setTimeout(() => {
      /* this process may have been the slow one: an answer that came meanwhile is heard first */
      setImmediate(() => {
        if (answered) return;
        done(`${bin}: no answer in ${timeoutMs / 1000} s`);
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      });
    }, timeoutMs);
    let answered = false;
    const done = (/** @type {string | null} */ failure) => { answered = true; clearTimeout(timer); resolve(failure); };
    child.once('error', (error) => done(`${bin}: ${error?.code ?? error?.message ?? error}`));
    child.once('exit', (code, signal) => done(code === 0 ? null : `${bin}: ${signal ?? `exit ${code}`}`));
  })));
  const why = failures.filter(Boolean).join(', ');
  return why ? { found: false, why } : { found: true };
}

/** Whether both programs run from this PATH, asked before the window opens: no answer in PROBE_TIMEOUT_MS is a no. */
export async function probeFfmpeg(path, { spawnImpl = spawn, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  return (await checkFfmpeg(path, { spawnImpl, timeoutMs })).found;
}

/** After a check that failed, how long until each next one: what was in the way may be gone. */
const RECHECK_WAITS_MS = [15_000, 60_000];

/**
 * Tell whether both programs run, and when they do not, look again: `tell` hears each answer, up to the first good one.
 * @param {string} path @param {(answer: FfmpegAnswer) => void} tell
 * @param {{ stopped?: () => boolean, waits?: number[], check?: (path: string) => Promise<FfmpegAnswer> }} [options]
 */
export async function followFfmpeg(path, tell, { stopped = () => false, waits = RECHECK_WAITS_MS, check = checkFfmpeg } = {}) {
  for (const wait of [0, ...waits]) {
    if (wait) await sleep(wait, undefined, { ref: false });
    if (stopped()) return;
    const answer = await check(path);
    if (stopped()) return;
    tell(answer);
    if (answer.found) return;
  }
}

/** The one installation the desktop started. An export can stop waiting without cancelling the download. */
export function ffmpegInstallation(recovered = () => false) {
  const events = new EventEmitter();
  /** @type {string | null | undefined} */
  let error;
  return {
    /** @param {string | null} result */
    finish(result) { error = result; events.emit('ready'); },
    /** @param {AbortSignal} signal */
    async wait(signal) {
      signal.throwIfAborted();
      if (error === undefined) await once(events, 'ready', { signal });
      else if (error !== null && recovered()) error = null;
      if (error !== null) throw new Error(error);
    },
  };
}

/** Whether this machine has a build to download. */
export const ffmpegDownloadable = (platform = process.platform, arch = process.arch) => Object.hasOwn(BUILDS, `${platform}-${arch}`);

let downloading = null;

/**
 * Download both programs into `ffmpegDir(dataDir)` (once; a download in progress is shared). `onProgress(0..1)`.
 * @param {string} dataDir @param {{ onProgress?: (fraction: number) => void, fetch?: typeof fetch }} [options]
 */
export function ensureFfmpeg(dataDir, { onProgress = () => {}, fetch: fetchImpl = fetch } = {}) {
  const dir = ffmpegDir(dataDir);
  if (ffmpegIn(dir)) return Promise.resolve(dir);
  downloading ??= fetchFfmpeg(dir, { onProgress, fetch: fetchImpl }).finally(() => { downloading = null; });
  return downloading;
}

/**
 * Download one platform's build into `dir`: both programs, and by default its license, its readme when it has
 * one, and where its source is (what the installer ships beside them). A download that stalls is tried again.
 * @param {string} dir
 * @param {{ platform?: string, arch?: string, license?: boolean, onProgress?: (fraction: number) => void, fetch?: typeof fetch, stallMs?: number }} [options]
 */
export async function fetchFfmpeg(dir, { platform = process.platform, arch = process.arch, license = true, onProgress = () => {}, fetch: fetchImpl = fetch, stallMs = STALL_MS } = {}) {
  const key = `${platform}-${arch}`;
  const build = BUILDS[key];
  if (!build) throw new Error(`There is no ffmpeg to download for ${key}: install it from ffmpeg.org.`);
  mkdirSync(dir, { recursive: true });
  const names = /** @type {const} */ (['ffmpeg', 'ffprobe']);
  const missing = names.filter((name) => !existsSync(join(dir, exe(name, platform))));
  /** each download's bytes so far and in all, for one fraction across them */
  const parts = new Map();
  const tell = () => {
    const all = [...parts.values()].reduce((n, p) => n + p.total, 0);
    if (all) onProgress(Math.min(0.99, [...parts.values()].reduce((n, p) => n + p.got, 0) / all));
  };
  const pinned = (/** @type {{ url: string, sha256: string }} */ from, /** @type {string} */ what) => retried(async () => {
    const part = { got: 0, total: 0 };
    parts.set(from.url, part);
    const bytes = await download(from.url, fetchImpl, stallMs, (size) => { part.total = size; }, (n) => { part.got += n; tell(); });
    if (createHash('sha256').update(bytes).digest('hex') !== from.sha256) throw new Error(`The ${what} download did not match its checksum; nothing was kept.`);
    return bytes;
  });
  const place = (/** @type {string} */ name, /** @type {Buffer} */ bytes) => {
    const target = join(dir, exe(name, platform));
    writeFileSync(`${target}.part`, bytes);
    chmodSync(`${target}.part`, 0o755);
    renameSync(`${target}.part`, target);
  };
  /** the archive's entries, when the build is one */
  let zip = null;
  let tar = null;
  if ('zip' in build) {
    if (missing.length || license) {
      zip = await pinned(build.zip, 'ffmpeg');
      for (const name of missing) place(name, unzipEntry(zip, `${build.zip.folder}/bin/${exe(name, platform)}`));
    }
  } else if ('tarXz' in build) {
    if (missing.length || license) {
      const archive = await pinned(build.tarXz, 'ffmpeg');
      const entries = [
        ...missing.map((name) => `${build.tarXz.folder}/bin/${exe(name, platform)}`),
        ...(license ? [`${build.tarXz.folder}/LICENSE.txt`] : []),
      ];
      tar = extractTarXz(archive, entries);
      for (const name of missing) place(name, /** @type {Buffer} */ (tar.get(`${build.tarXz.folder}/bin/${exe(name, platform)}`)));
    }
  } else {
    await Promise.all(missing.map(async (name) => place(name, await pinned(build[name], name))));
  }
  if (license) {
    if (zip) {
      writeFileSync(join(dir, 'LICENSE'), unzipEntry(zip, `${build.zip.folder}/LICENSE`));
      writeFileSync(join(dir, 'README'), unzipEntry(zip, `${build.zip.folder}/README.txt`));
    } else if (tar) {
      writeFileSync(join(dir, 'LICENSE'), /** @type {Buffer} */ (tar.get(`${build.tarXz.folder}/LICENSE.txt`)));
    } else {
      writeFileSync(join(dir, 'LICENSE'), readFileSync(new URL('./ffmpeg-GPLv3.txt', import.meta.url)));
    }
    writeFileSync(join(dir, 'SOURCE'), sourceNote(key));
  }
  onProgress(1);
  return dir;
}

/**
 * One file out of a zip in memory, by its name: found in the central directory, stored or deflated. A zip of
 * programs under 4 GB, so no Zip64.
 * @param {Buffer} zip @param {string} name
 */
export function unzipEntry(zip, name) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('The ffmpeg download is not a zip.');
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const skip = nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`${name} is compressed in a way this can't read (method ${method}).`);
    }
    at += 46 + skip;
  }
  throw new Error(`The ffmpeg download has no ${name}.`);
}

/**
 * Extract selected entries from a `.tar.xz` archive in one decompression pass and return each entry's bytes.
 * @param {Buffer} archive @param {readonly string[]} names @returns {Map<string, Buffer>}
 */
export function extractTarXz(archive, names) {
  const files = new Map();
  if (!names.length) return files;
  const dir = mkdtempSync(join(tmpdir(), 'of-tar-'));
  try {
    const r = spawnSync('tar', ['-xJf', '-', '-C', dir, ...names], { input: archive, windowsHide: true });
    if (r.error || r.status !== 0) {
      if (/not found in archive/i.test(String(r.stderr ?? ''))) throw new Error(`The ffmpeg download has no ${names.join(', ')}.`);
      throw new Error('The ffmpeg download is not a valid tar.xz archive.');
    }
    for (const name of names) {
      const file = join(dir, name);
      if (!existsSync(file)) throw new Error(`The ffmpeg download has no ${name}.`);
      files.set(name, readFileSync(file));
    }
    return files;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Used by the accompanying SOURCE record and the online release check.
export function ffmpegAssets(key) {
  const build = BUILDS[key];
  if (!build) throw new Error(`Unknown FFmpeg target: ${key}`);
  return 'zip' in build ? [build.zip] : 'tarXz' in build ? [build.tarXz] : [build.ffmpeg, build.ffprobe];
}

/**
 * List the exact inputs and distinguish upstream FFmpeg from the builders'
 * library sources, patches and scripts. Keep release links separate from the
 * download URLs, whose parent directories are not browsable.
 * @param {string} key <platform>-<arch>
 */
export function sourceNote(key) {
  const build = BUILDS[key];
  const assets = ffmpegAssets(key);
  return [
    `FFmpeg ${'shown' in build ? build.shown : build.version}, ${build.by}.`,
    'OpenFilm invokes ffmpeg and ffprobe as separate programs. See LICENSE for GNU GPL version 3.',
    `Upstream release: ${build.release.replace('/releases/download/', '/releases/tag/')}`,
    `FFmpeg source: https://github.com/FFmpeg/FFmpeg/archive/${build.commit}.tar.gz`,
    ...('shown' in build ? [] : [`Release tarball: https://ffmpeg.org/releases/ffmpeg-${build.version}.tar.xz`]),
    ...build.buildInfo,
    '',
    `Original downloads for ${key} (SHA-256 before extraction and signing)`,
    ...assets.map(({ sha256, url }) => `${sha256}  ${url}`),
    '',
    'For build details, source availability and reporting a missing file:',
    'https://github.com/openfilm/openfilm/blob/main/docs/media-sources.md',
    '',
  ].join('\n');
}

/** One file's bytes; one that stops coming for `stallMs` is an error. */
export async function download(url, fetchImpl, stallMs, onSize = () => {}, onBytes = () => {}) {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), stallMs);
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), stallMs); };
  try {
    const res = await fetchImpl(url, { signal: stop.signal });
    if (!res.ok || !res.body) throw new Error(`Downloading ${url.split('/').pop()} failed (${res.status}).`);
    onSize(Number(res.headers.get('content-length')) || 0);
    const chunks = [];
    for await (const chunk of res.body) {
      alive();
      chunks.push(chunk);
      onBytes(chunk.length);
    }
    return Buffer.concat(chunks);
  } catch (e) {
    if (stop.signal.aborted) throw new Error(`Downloading ${url.split('/').pop()} stalled.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** An attempt, made again when it fails, TRIES times in all. */
export async function retried(attempt) {
  for (let i = 1; ; i++) {
    try { return await attempt(); } catch (e) { if (i >= TRIES) throw e; }
  }
}

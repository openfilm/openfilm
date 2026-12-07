/**
 * The Node the installer brings (scripts/release.mjs puts it in the app's resources, `runtime/node`): what the app's
 * own Node programs run on (src/node-runtime.mjs), so that Electron never has to run as Node and the release can turn
 * its RunAsNode fuse off. The same Node as the Electron the app is built on (Electron 45: Node 24.22.3), at its
 * latest release, from nodejs.org, each archive checked against the sha256 pinned here (from the release's
 * SHASUMS256.txt). Only the program and its license are kept.
 *
 * On a Mac the program comes signed by the Node.js Foundation: that signature is checked too (`nodeSignedByItsMakers`)
 * before the release signs it again as OpenFilm's, with only what Node needs on the chip it is for (`nodeEntitlements`),
 * and then checks what it signed (`checkSignedNode`).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { download, retried, unzipEntry } from '../src/ffmpeg-runtime.mjs';

export const NODE_VERSION = '24.22.3';
const DIST = `https://nodejs.org/dist/v${NODE_VERSION}`;
/** a download that brings nothing for this long has stalled */
const STALL_MS = 60_000;
/** the Node.js Foundation's team, whose Developer ID signs Node for macOS */
const NODE_TEAM = 'HX7739G8FX';

/** Each platform's archive, its sha256 and its program in it. */
const BUILDS = Object.freeze({
  'darwin-arm64': { file: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`, sha256: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd' },
  'darwin-x64': { file: `node-v${NODE_VERSION}-darwin-x64.tar.gz`, sha256: '977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7' },
  'linux-x64': { file: `node-v${NODE_VERSION}-linux-x64.tar.gz`, sha256: '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2' },
  'win32-x64': { file: `node-v${NODE_VERSION}-win-x64.zip`, sha256: 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f' },
  'win32-arm64': { file: `node-v${NODE_VERSION}-win-arm64.zip`, sha256: 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14' },
});

/**
 * Put one platform's Node in `dir`: `node` (`node.exe` on Windows) and its LICENSE. Answers the program's path.
 * @param {string} dir @param {{ platform: string, arch: string, fetch?: typeof fetch }} options
 */
export async function fetchNode(dir, { platform, arch, fetch: fetchImpl = fetch }) {
  const build = BUILDS[`${platform}-${arch}`];
  if (!build) throw new Error(`There is no Node to bring for ${platform}-${arch}.`);
  /* a download that stalls is tried again (ffmpeg-runtime.mjs) */
  const archive = await retried(async () => {
    const bytes = await download(`${DIST}/${build.file}`, fetchImpl, STALL_MS);
    if (createHash('sha256').update(bytes).digest('hex') !== build.sha256) throw new Error(`${build.file} did not match its checksum; nothing was kept.`);
    return bytes;
  });
  const folder = build.file.replace(/\.(?:tar\.gz|zip)$/, '');
  const windows = platform === 'win32';
  const entry = windows
    ? (/** @type {string} */ name) => unzipEntry(archive, `${folder}/${name}`)
    : ((tar) => (/** @type {string} */ name) => untarEntry(tar, `${folder}/${name}`))(gunzipSync(archive));
  mkdirSync(dir, { recursive: true });
  const program = join(dir, windows ? 'node.exe' : 'node');
  writeFileSync(program, entry(windows ? 'node.exe' : 'bin/node'));
  chmodSync(program, 0o755);
  writeFileSync(join(dir, 'LICENSE'), entry('LICENSE'));
  return program;
}

/** Whether a Mac's Node is the one the Node.js Foundation signed (macOS's codesign checks it, whatever its chip). */
export function nodeSignedByItsMakers(program) {
  if (spawnSync('/usr/bin/codesign', ['--verify', '--strict', program]).status !== 0) return false;
  const shown = spawnSync('/usr/bin/codesign', ['--display', '--verbose=2', program], { encoding: 'utf8' });
  return `${shown.stdout}${shown.stderr}`.split('\n').includes(`TeamIdentifier=${NODE_TEAM}`);
}

/**
 * What the release signs a Mac's Node with, by the chip it is for: JavaScript's compiler and nothing more. On an Apple
 * chip V8 keeps its code in MAP_JIT memory (allow-jit); on an Intel one it also makes memory it reserved otherwise
 * executable, which the hardened runtime refuses without allow-unsigned-executable-memory (build/entitlements.node.x64.plist):
 * signed with allow-jit alone, the Intel Node of 0.5.0 and 0.5.1 stopped as it started (openfilm/openfilm#549).
 * @param {string} arch 'arm64' | 'x64'
 */
export function nodeEntitlements(arch) {
  if (arch !== 'arm64' && arch !== 'x64') throw new Error(`There is no Mac Node for ${arch}.`);
  return fileURLToPath(new URL(`../build/entitlements.node${arch === 'x64' ? '.x64' : ''}.plist`, import.meta.url));
}

/** A property list (a file's bytes, or what codesign printed) as JSON. @param {Buffer | string} plist */
const plistJson = (plist) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: plist, encoding: 'utf8' }));
/** entitlements in one order, to compare @param {Record<string, unknown>} list */
const ordered = (list) => JSON.stringify(Object.keys(list).sort().map((key) => [key, list[key]]));

/** What a signed program is signed with: the hardened runtime or not, and its entitlements. @param {string} program */
export function signedWith(program) {
  const shown = spawnSync('/usr/bin/codesign', ['--display', '--verbose=1', program], { encoding: 'utf8' });
  if (shown.status !== 0) throw new Error(`${program} is not signed: ${shown.stderr.trim()}`);
  const xml = execFileSync('/usr/bin/codesign', ['--display', '--entitlements', '-', '--xml', program], { stdio: ['ignore', 'pipe', 'ignore'] });
  return {
    runtime: /^CodeDirectory .*\bflags=0x[0-9a-f]+\([^)]*\bruntime\b/m.test(shown.stderr),
    entitlements: xml.length ? plistJson(xml) : {},
  };
}

/* what the check runs: V8 compiles and optimizes, WebAssembly runs, a second isolate (a worker) starts */
const STARTS = `const { Worker } = require('node:worker_threads');
const wasm = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from([0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,3,2,1,0,7,7,1,3,97,100,100,0,0,10,9,1,7,0,32,0,32,1,106,11]))).exports.add(2, 3);
let hot = 0; for (let i = 0; i < 3e6; i++) hot = (hot + i) | 0;
new Worker('require("node:worker_threads").parentPort.postMessage(2)', { eval: true })
  .once('message', (worker) => console.log(JSON.stringify({ version: process.version, arch: process.arch, wasm, worker })));`;

/**
 * The release's check of the Mac Node it signed: the hardened runtime, exactly the entitlements meant for its chip, and
 * it starts and runs JavaScript (STARTS). An Intel build is run under Rosetta on an Apple chip, as the release runner
 * builds it there; an Apple-chip build cannot run on an Intel Mac, where only its signature is checked (`ran: false`).
 * Throws what is wrong.
 * @param {string} program
 * @param {{ arch: string, entitlements?: string, version?: string }} options `entitlements`: the file it was meant to
 *   be signed with (`nodeEntitlements(arch)`); `version`: the Node it is (NODE_VERSION's)
 */
export function checkSignedNode(program, { arch, entitlements = nodeEntitlements(arch), version = `v${NODE_VERSION}` }) {
  const signed = signedWith(program);
  if (!signed.runtime) throw new Error(`${program} is not signed with the hardened runtime.`);
  const meant = plistJson(readFileSync(entitlements));
  if (ordered(signed.entitlements) !== ordered(meant)) {
    throw new Error(`${program} is signed with the entitlements ${JSON.stringify(signed.entitlements)}, not ${entitlements}'s ${JSON.stringify(meant)}.`);
  }
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  /* Rosetta translates an Intel program the first time it runs it: give that time */
  const ran = spawnSync('/usr/bin/arch', [arch === 'x64' ? '-x86_64' : '-arm64', program, '-e', STARTS], { encoding: 'utf8', env, timeout: 180_000 });
  if (/Bad CPU type/i.test(ran.stderr ?? '')) {
    if (arch === 'arm64') return { ran: false };
    throw new Error(`${program} is for an Intel Mac and this Mac cannot run it to check it: install Rosetta (softwareupdate --install-rosetta --agree-to-license).`);
  }
  let said = null;
  try { said = JSON.parse(ran.stdout.trim().split('\n').pop() ?? ''); } catch { /* it said nothing */ }
  if (ran.status !== 0 || said?.version !== version || said.arch !== arch || said.wasm !== 5 || said.worker !== 2) {
    const how = ran.error ? ran.error.message : ran.signal ? `stopped by ${ran.signal}` : `exit ${ran.status}`;
    throw new Error(`${program} (${arch}) does not start as signed (${how}):\n${`${ran.stdout}\n${ran.stderr}`.trim()}`);
  }
  return { ran: true };
}

/**
 * One file out of a tar in memory, by its name: ustar headers, 512-byte blocks; the long-name and pax records before
 * an entry are passed over (the names wanted here are short).
 * @param {Buffer} tar @param {string} name
 */
export function untarEntry(tar, name) {
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const field = (/** @type {number} */ from, /** @type {number} */ length) => header.toString('utf8', from, from + length).replace(/\0.*$/s, '');
    const prefix = field(345, 155);
    const path = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1) || '0';
    if (path === name && type === '0') return Buffer.from(tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`The Node download has no ${name}.`);
}

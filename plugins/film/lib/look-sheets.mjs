// @ts-check
/** Limits for a contact sheet read into a conversation. The original frame and export paths never use them. */
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SHEET_BYTES = 512 * 1024;
export const SHEET_PIXELS = 2_200_000;
const EDGE = 1950; // Four 480-wide cells, including their gutters.
const KEPT = 64; // At most 32 MiB of previews, plus their small time indexes, per project.

/**
 * Reduce thumbnails before embedding them. Keep time labels at their original font size and leave space for
 * a waveform, its legend, the gaps and padding. The picture fits the cell even for an unusually tall source.
 * @param {number} n @param {{ width: number, height: number }} meta @param {boolean} sound
 */
export function sheetLayout(n, meta, sound) {
  const ratio = meta.height / meta.width || 9 / 16;
  const cols = n === 0 ? 4 : n <= 4 ? n : n <= 9 ? 3 : n <= 12 ? 4
    : Math.max(4, Math.min(18, Math.round(Math.sqrt(n * ratio))));
  const rows = Math.ceil(n / cols);
  const extra = sound ? (n ? 112 : 352) : 0;
  let cellW = Math.min(480, Math.floor((EDGE - 6) / cols) - 6);
  for (;;) {
    const width = cols * (cellW + 6) + 6;
    const maxH = Math.floor((Math.min(EDGE, SHEET_PIXELS / width) - extra - 6) / Math.max(rows, 1)) - 6;
    const cellH = Math.max(1, Math.round(cellW * ratio));
    if (!n || cellH <= maxH || cellW <= 96) return { cols, cellW, cellH: Math.min(maxH, cellH) };
    cellW--;
  }
}

/** @param {Buffer | string} data */
const digest = (data) => createHash('sha256').update(data).digest('hex');

/** A local file's revision without reading a whole video. No absolute path is written to the index.
 * @param {string} file */
export function mediaRevision(file) {
  const s = statSync(file, { bigint: true });
  return digest([file, s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('\0'));
}

/** @param {string} file @param {number} limit */
function readSmall(file, limit) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > limit || !stat.size) throw new Error('Invalid preview');
  return readFileSync(file);
}

/** @param {string} file @param {Buffer | string} data */
function replace(file, data) {
  const part = join(dirname(file), `.${randomUUID()}.tmp`);
  try {
    writeFileSync(part, data, { flag: 'wx', mode: 0o600 });
    renameSync(part, file);
  } finally { rmSync(part, { force: true }); }
}

/** Only prune our own generated entries. Leave links and unrelated files alone.
 * @param {string} root @param {string} keep */
function prune(root, keep) {
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter(e => e.isDirectory() && /^[a-f0-9]{32}$/.test(e.name) && e.name !== keep);
  if (dirs.length < KEPT) return;
  const all = dirs.map(e => join(root, e.name)).map(path => ({ path, at: lstatSync(path).mtimeMs }));
  for (const { path } of all.sort((a, b) => b.at - a.at).slice(KEPT - 1)) {
    if (!lstatSync(path).isDirectory()) continue;
    for (const e of readdirSync(path, { withFileTypes: true })) {
      if (e.isFile() && (e.name === 'frames.json' || /\.(jpg|png)$/.test(e.name))) rmSync(join(path, e.name));
    }
    try { rmdirSync(path); } catch { /* something else is kept here */ }
  }
}

/**
 * Reuse only the picture of an unchanged source video. Never cache a timeline, a transcript, live checks or
 * an agent's interpretation of a scene. The ordered times matter even when the first and last times agree.
 * @param {string} dir @param {string} stem
 * @param {{ revision: string, times: number[], from: number, to: number, decoder: string[] }} sample
 * @param {() => Promise<{ data: Buffer, ext: string }>} draw
 * @param {() => string} revision
 */
export async function videoSheet(dir, stem, sample, draw, revision) {
  const root = join(dir, 'sheets');
  const key = digest(JSON.stringify({ version: 1, ...sample })).slice(0, 32);
  const folder = join(root, key);
  const index = join(folder, 'frames.json');
  try {
    mkdirSync(root, { mode: 0o700, recursive: true });
    if (!lstatSync(root).isDirectory()) throw new Error('Not a cache directory');
    mkdirSync(folder, { mode: 0o700, recursive: true });
    if (!lstatSync(folder).isDirectory()) throw new Error('Not a cache entry');
  } catch {
    // Previewing must still work on a drive which cannot store the index.
    const picture = await draw();
    const file = join(dir, `${stem}.${picture.ext}`);
    replace(file, picture.data);
    return { file, reused: false };
  }
  try {
    const info = JSON.parse(readSmall(index, 16 * 1024).toString('utf8'));
    if (info.key === key && (info.ext === 'jpg' || info.ext === 'png') && JSON.stringify(info.times) === JSON.stringify(sample.times)) {
      const file = join(folder, `${stem}.${info.ext}`);
      if (digest(readSmall(file, SHEET_BYTES)) === info.digest && revision() === sample.revision) return { file, reused: true };
    }
  } catch { /* missing or incomplete: draw again */ }
  const picture = await draw();
  const file = join(folder, `${stem}.${picture.ext}`);
  replace(file, picture.data);
  try {
    if (revision() === sample.revision) replace(index, JSON.stringify({ key, times: sample.times, ext: picture.ext, digest: digest(picture.data) }));
    prune(root, key);
  } catch { /* the sheet is available even if its index could not be saved */ }
  return { file, reused: false };
}

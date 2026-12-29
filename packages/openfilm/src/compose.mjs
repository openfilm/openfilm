// @ts-check
// The compositor for any graphics chip (rust/compose): where it is, which chip it draws on, and what it is told beside a
// draw list.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unpacked } from './node-program.mjs';
import { composeSource } from './seekable.mjs';

/** The program built for this computer, null where there is none. A test may say where another one is. */
export function composeExecutable() {
  const said = process.env.OPENFILM_COMPOSE_EXE;
  if (said) return said;
  if (process.platform !== 'win32' || process.arch !== 'x64') return null;
  const built = unpacked(fileURLToPath(new URL('./native-compose/openfilm-compose.exe', import.meta.url)));
  return existsSync(built) ? built : null;
}

/** Whether an export draws with it what it can. Asked for by name (OPENFILM_COMPOSE=1) until it has been timed on the chips
 * of real Windows computers. */
export const composes = () => process.env.OPENFILM_COMPOSE === '1' && composeExecutable() != null;

/** @typedef {{ version: number, name: string, kind: string, backend: string, driver: string, deep: boolean }} Chip */
/** @type {Map<string, Promise<Chip | null>>} */
const chips = new Map();
/** The graphics chip it draws on, null where it finds none of its own kind: asked once a launch.
 * @returns {Promise<Chip | null>} */
export function composeChip() {
  const exe = composeExecutable();
  if (!exe) return Promise.resolve(null);
  const chip = chips.get(exe) ?? new Promise((resolve) => {
    execFile(exe, ['--about'], { timeout: 20_000, windowsHide: true }, (error, stdout) => {
      try { resolve(error ? null : JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
  chips.set(exe, chip);
  return chip;
}

/** Up to this many pixels the processor hands footage over sooner than a chip does whose pictures come back from it. */
const LIGHT = 1920 * 1088;

/** @typedef {NonNullable<Awaited<ReturnType<typeof composeSource>>> & { input?: string[] }} Source
 * @typedef {{ args: string[], pixels: 'nv12' | 'bgra' }} Encode */

/** What the program is handed: a draw list (plugins/film/lib/draw-list.mjs), and beside it how each of its movies is coded
 * and what FFmpeg is told to decode it with, and where the pictures go: to an encoder of FFmpeg's the program starts
 * itself, or raw to its standard output.
 * `input`: what FFmpeg is told to decode large footage with.
 * @template {{ movies: { file: string }[] }} List
 * @param {List} list @param {{ input?: string[], encode?: Encode, signal?: AbortSignal }} [how]
 * @returns {Promise<List & { sources: Source[], encode?: Encode }>} */
export async function composeJob(list, { input = [], encode, signal } = {}) {
  /** @type {Map<string, Promise<Source>>} */
  const known = new Map();
  const sources = await Promise.all(list.movies.map(({ file }) => {
    const source = known.get(file) ?? composeSource(file, signal).then((found) => {
      if (!found) throw new Error('footage this compositor does not read: ' + file);
      return { ...found, ...(input.length && found.width * found.height > LIGHT ? { input } : {}) };
    });
    known.set(file, source);
    return source;
  }));
  return { ...list, sources, ...(encode ? { encode } : {}) };
}

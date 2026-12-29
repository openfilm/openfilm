// @ts-check
// A draw list's pictures as they come from a compositor, before any encoder: what a test holds against the browser's.
import { spawn, spawnSync } from 'node:child_process';
import { composeExecutable, composeJob, composes } from 'openfilm/kernel/compose';
import { metalExecutable } from 'openfilm/kernel/macos-metal';
import { DRAW_LIST } from './draw-list.mjs';

/** Why a test finds no compositor on this computer, null where there is one. The one for any graphics chip is asked for by
 * name here, and may draw where there is no chip at all, as on the machines tests run on. */
export function noCompositor() {
  if (spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status !== 0) return 'no FFmpeg';
  if (process.platform === 'darwin') return composes() || (process.arch === 'arm64' && spawnSync('xcrun', ['-f', 'swiftc']).status === 0) ? null : 'the Mac compositor';
  // A browser draws by the chip of the computer it is on, each a little its own way: compared there when asked for.
  if (process.platform === 'win32' && !process.env.CI && process.env.OPENFILM_COMPOSE !== '1') return "compared with this computer's browser when asked for: OPENFILM_COMPOSE=1";
  process.env.OPENFILM_COMPOSE ??= '1';
  process.env.OPENFILM_COMPOSE_SOFTWARE ??= '1';
  // A browser that finds no chip shows footage in the colors of the nearest pixels. By Direct3D it draws as everywhere else.
  process.env.OPENFILM_ANGLE ??= 'd3d11';
  return composes() ? null : 'no compositor for this computer';
}

/** Rows of BGRA, a frame after another. Both compositors draw the same list: OPENFILM_COMPOSE_EXE names the one for any
 * graphics chip, for the tests written with the Mac's own.
 * @param {import('./metal.mjs').MetalPlan} plan @param {{ input?: string[] }} [how] @returns {Promise<Buffer>} */
export async function drawRaw(plan, { input } = {}) {
  const portable = composeExecutable();
  const exe = portable ?? await metalExecutable(), job = portable ? await composeJob({ ...plan, version: DRAW_LIST }, { input }) : plan;
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [], { windowsHide: true });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const errors = [];
    child.stdout.on('data', data => out.push(data));
    child.stderr.on('data', data => errors.push(data));
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(String(Buffer.concat(errors)))));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(job) + '\n');
  });
}

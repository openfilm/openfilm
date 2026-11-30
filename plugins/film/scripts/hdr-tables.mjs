// @ts-check
/**
 * The tables OpenFilm converts HDR footage to SDR with before it grades it (openfilm's seekable.mjs, graded copies):
 * how the browser shows footage shot in HLG (an iPhone's) and in PQ, learned from it (browser-color.mjs learnedLook:
 * a page of flat patches of every color, shown and read back), at 17 colors a side (as close to the browser as 33 on a
 * real iPhone HLG frame: 2.6 levels apart on average, the rest of it a video's compression), written as
 * packages/openfilm/src/color/transforms/hdr-{hlg,pq}-sdr.cube. Run again when the browser changes how it shows HDR:
 *
 *   node plugins/film/scripts/hdr-tables.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from 'openfilm/browser';
import { learnedLook, looksDir } from '../lib/browser-color.mjs';

const SIDE = 17;
/* where OpenFilm's own color transforms are, by their public name */
const out = dirname(fileURLToPath(import.meta.resolve('openfilm/color/transforms/out-rec709.ctf')));
const browser = await launch();
try {
  for (const [name, transfer] of [['hlg', 'arib-std-b67'], ['pq', 'smpte2084']]) {
    const kind = { source: /** @type {const} */ ('video'), codec: 'hevc', depth: 10, matrix: 'bt2020nc', primaries: 'bt2020', transfer, range: /** @type {const} */ ('tv') };
    const cube = await learnedLook(browser, kind, '');
    if (!cube) throw new Error(`the browser's ${name} could not be learned here`);
    const rows = readFileSync(join(looksDir(), cube), 'utf8').split('\n').slice(1).filter(Boolean);
    const side = Math.round(rows.length ** (1 / 3));
    const step = (side - 1) / (SIDE - 1);
    if (!Number.isInteger(step)) throw new Error(`a table of ${side} a side does not thin to ${SIDE}`);
    const lines = [`TITLE "How ${browser.version()} shows ${name.toUpperCase()} footage (BT.2020), in SDR (sRGB)"`, `LUT_3D_SIZE ${SIDE}`];
    for (let b = 0; b < SIDE; b++) for (let g = 0; g < SIDE; g++) for (let r = 0; r < SIDE; r++) {
      lines.push(rows[((b * step) * side + g * step) * side + r * step].split(' ').map((v) => Number(Number(v).toFixed(4)).toString()).join(' '));
    }
    writeFileSync(join(out, `hdr-${name}-sdr.cube`), `${lines.join('\n')}\n`);
    console.log(`hdr-${name}-sdr.cube from ${browser.version()}`);
  }
} finally {
  await browser.close();
}

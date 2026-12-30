// @ts-check
/**
 * A clip's grade as film.html says it: its style's `--of-lut` (SPEC.md), the color transform files it goes through in
 * order. OpenFilm's own grades put them in three parts, each a file of the project:
 *
 *   input     `looks/in-<footage>.ctf`: the footage into the working space, ACEScct (a camera's log, HDR, or the
 *             exact inverse of the output for ordinary video), one for each kind of footage
 *   layers    any other files: what the grade does, a layer each, in ACEScct; a layer clips share grades them together.
 *             A clip's own are `looks/shot-<id>.ctf` and, put over it one after another, `shot-<id>~2.ctf`, `~3`…
 *   output    `looks/out-<display>.ctf`: ACEScct to the screen, the same for the whole film
 *
 *   after     anything after the output: a LUT made for what the screen shows (most `.cube` looks are), kept last;
 *             the library's filters (`looks/filter-<name>-<strength>.ctf`, adjust.mjs) are said to be by their name,
 *             so ordinary video with nothing else graded names its filter alone
 *
 * The part a file plays is said by its name, so a person, an agent and the workbench all read a clip's grade the same
 * way, from film.html alone. A list that is not in parts (a LUT someone added) is kept as it is: a layer goes in
 * before an output, after an input, or at the end. Nothing here reads files; it works on the style's text.
 */
import { declarations } from '../css-declarations.mjs';

/** Where OpenFilm keeps a project's color transform files. */
export const LOOKS = 'looks';
/** The output every film's clips end with unless it says another, and the input of ordinary (SDR) footage. */
export const OUTPUT = `${LOOKS}/out-rec709.ctf`;
export const SDR_INPUT = `${LOOKS}/in-rec709.ctf`;
export const IMPORTED_LUTS = `${LOOKS}/luts`;

const IMPORTED = new RegExp(`(?:^|/)${IMPORTED_LUTS}/[^/]+\\.cube$`, 'i');
/** Whether a URL names a screen LUT imported into this project: as a style names it, or by its whole address, as the page
    that draws it does. @param {string} url */
export function isImportedLut(url) {
  return IMPORTED.test(url.split(/[?#]/)[0]);
}

/** A file's part in a grade, by its name: `screen` is made for what the screen shows. @param {string} url @returns {'input' | 'output' | 'layer' | 'screen'} */
export function roleOf(url) {
  const name = url.split(/[?#]/)[0].split('/').pop() ?? '';
  return /^in-[\w.-]*\.ctf$/i.test(name) ? 'input' : /^out-[\w.-]*\.ctf$/i.test(name) ? 'output' : /^filter-[\w.-]*\.ctf$/i.test(name) || isImportedLut(url) ? 'screen' : 'layer';
}

/** The files a style grades by, in order, as written (`url(…)`); none without `--of-lut`. @param {string | null | undefined} style */
export function chainOf(style) {
  const value = declarations(style ?? '').findLast(([prop]) => prop === '--of-lut')?.[1] ?? '';
  return [...value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi)].map((m) => (m[1] ?? m[2] ?? m[3]).trim()).filter(Boolean);
}

/** Steps whose LUT the inspector explicitly removed or replaced on this clip. @param {string | null | undefined} style */
export function detachedLuts(style) {
  const ids = declarations(style ?? '').findLast(([p]) => p === '--of-lut-detached')?.[1];
  return ids?.split(/\s+/).filter(id => /^[a-z0-9-]+$/i.test(id)) ?? [];
}

/**
 * `style` grading by `chain` (none: `--of-lut` taken out), its other declarations as they were. Null when nothing is
 * left of it. @param {string | null | undefined} style @param {readonly string[]} chain
 * @param {readonly string[]} [detached] Update the inspector's per-clip exceptions with the chain, including on undo.
 */
export function withChain(style, chain, detached) {
  const kept = declarations(style ?? '').filter(([p]) => p !== '--of-lut' && (!detached || p !== '--of-lut-detached'));
  if (detached?.length) kept.push(['--of-lut-detached', detached.join(' ')]);
  if (chain.length) kept.push(['--of-lut', chain.map((u) => `url(${/[\s()]/.test(u) ? `"${u}"` : u})`).join(' ')]);
  const text = kept.map(([p, v]) => (v ? `${p}: ${v}` : p)).join('; ');
  return text || null;
}

/**
 * A chain's parts: its input, its layers in order, its output (each null when it has none), and what comes after the
 * output. @param {readonly string[]} chain
 */
export function partsOf(chain) {
  const input = chain[0] && roleOf(chain[0]) === 'input' ? chain[0] : null;
  const from = input ? 1 : 0;
  const out = chain.findLastIndex((u, i) => i >= from && roleOf(u) === 'output');
  if (out >= 0) return { input, layers: chain.slice(from, out), output: chain[out], after: chain.slice(out + 1) };
  /* no output: what is made for the screen at its end is after it all the same */
  let end = chain.length;
  while (end > from && roleOf(chain[end - 1]) === 'screen') end--;
  return { input, layers: chain.slice(from, end), output: null, after: chain.slice(end) };
}

/**
 * A chain with `layer` in it, the parts it needs around it: an input (`input`, or the chain's own, else SDR_INPUT)
 * and an output (the chain's own, else OUTPUT). A layer it has already stays where it is; a clip's own go in order.
 * @param {readonly string[]} chain @param {string} layer @param {{ input?: string }} [how]
 */
export function withLayer(chain, layer, { input } = {}) {
  const p = partsOf(chain);
  return [input ?? p.input ?? SDR_INPUT, ...withIn(p.layers, layer), p.output ?? OUTPUT, ...p.after];
}
/** `layers` with `layer` among them: last, but one of a clip's own goes under those put over it. @param {readonly string[]} layers @param {string} layer */
function withIn(layers, layer) {
  if (layers.includes(layer)) return [...layers];
  const over = isOwnLayer(layer) ? layers.findIndex((l) => isOwnLayer(l) && layerNumber(l) > layerNumber(layer)) : -1;
  return over < 0 ? [...layers, layer] : [...layers.slice(0, over), layer, ...layers.slice(over)];
}

/** A chain with its input changed to `input`: the rest as it was (OUTPUT when it has none). @param {readonly string[]} chain @param {string} input */
export function withInput(chain, input) {
  const p = partsOf(chain);
  return [input, ...p.layers, p.output ?? OUTPUT, ...p.after];
}

/**
 * A chain without `layer`; with nothing left between ordinary footage's input and the output, neither (the clip plays
 * as it is, exactly, through what it has for the screen). @param {readonly string[]} chain @param {string} layer
 */
export function withoutLayer(chain, layer) {
  const p = partsOf(chain);
  const layers = p.layers.filter((l) => l !== layer), after = p.after.filter((l) => l !== layer);
  if (!layers.length && (!p.input || p.input === SDR_INPUT)) return after;
  return [...(p.input ? [p.input] : []), ...layers, ...(p.output ? [p.output] : []), ...after];
}

/**
 * A chain with `screen` (a file made for the screen) in place of those of its own for the screen that `mine` says are
 * (a library filter's), last; null takes those out. Ordinary video with nothing else graded names it alone.
 * @param {readonly string[]} chain @param {string | null} screen @param {(url: string) => boolean} mine
 */
export function withScreen(chain, screen, mine) {
  const p = partsOf(chain);
  const after = [...p.after.filter((u) => !mine(u)), ...(screen ? [screen] : [])];
  if (!p.layers.length && (!p.input || p.input === SDR_INPUT)) return after;
  return [...(p.input ? [p.input] : []), ...p.layers, p.output ?? OUTPUT, ...after];
}

/** The layer a clip's own changes go in: `looks/shot-<clip id>.ctf` (a file name from its id, as any system allows; never
    taken for an input or an output); `number` 2 and on, one put over it: `shot-<clip id>~2.ctf`. @param {string} id @param {number} [number] */
export const ownLayer = (id, number = 1) => `${LOOKS}/shot-${id.replace(/[\\/:*?"<>|#%\s]+/g, '-')}${number > 1 ? `~${number}` : ''}.ctf`;

/** Whether a file is a clip's own layer (ownLayer), whichever clip's. */
export const isOwnLayer = (/** @type {string} */ url) => /(?:^|\/)shot-[^/]*\.ctf(?:[?#]|$)/i.test(url);
/** Which of a clip's own layers a file is, by its name: 1, or the number of one put over it. @param {string} url */
export const layerNumber = (url) => Number(/~(\d+)\.ctf(?:[?#]|$)/i.exec(url)?.[1] ?? 1);
/** The numbers of a clip's own layers in its grade, in the order they are applied (which need not be that of the numbers: a layer moved under another keeps its own). @param {readonly string[]} chain @returns {number[]} */
export const ownNumbers = (chain) => [...new Set(partsOf(chain).layers.filter(isOwnLayer).map(layerNumber))];
const nameOf = (/** @type {string} */ url) => url.split(/[?#]/)[0].split('/').pop() ?? '';

/**
 * The layer of a grade a clip's own changes are in (`number`: which of them): the one named after it (ownLayer), else the
 * last one named after another clip (one it was split off from, or copied of); null: none yet.
 * @param {readonly string[]} chain @param {string} id @param {number} [number]
 */
export function ownIn(chain, id, number = 1) {
  const { layers } = partsOf(chain), own = nameOf(ownLayer(id, number));
  return layers.findLast((l) => nameOf(l) === own) ?? layers.findLast((l) => isOwnLayer(l) && layerNumber(l) === number) ?? null;
}

/** A file of a grade that is drawn for each moment (moving.mjs): the project's own (`url`, as the chain names it) or one
    that comes with OpenFilm (`standard`, its name); `own`, a layer some numbers go in: which of the clip's it is;
    `placed`, one that works in a part of the picture alone: which. */
/** @typedef {{ url?: string, standard?: string, own?: number, placed?: number, name: string }} MovedFile */

/**
 * The files a clip whose color moves, or works in a part of its picture alone, goes through, in two parts: `first`, those
 * its picture goes through before anything of the kind, as files a copy of its video can be made by (a camera's footage or
 * HDR into the picture a screen shows, at the file's own depth), and `then`, those it is drawn through from there.
 * `names`: what moves (moving.mjs COLOR_PARTS, those of a layer over the first with its number); `placed`: the numbers of
 * its layers that have a place in the picture. A first layer for the numbers is put in where the grade has none.
 * @param {readonly string[]} chain @param {string} id @param {readonly string[]} names @param {readonly number[]} [placed]
 * @returns {{ first: string[], then: MovedFile[] }}
 */
export function movingChain(chain, id, names, placed = []) {
  const p = partsOf(chain);
  /* everything but how strong a filter or a LUT at the end of the grade is, is said in one of the clip's own layers */
  const moved = new Set(names.filter((n) => n !== 'filter' && n !== 'lut').map((n) => Number(/-(\d+)$/.exec(n)?.[1] ?? 1)));
  const layer = moved.size > 0 || placed.length > 0;
  const of = (/** @type {Iterable<number>} */ numbers) => new Map([...numbers].map((n) => [ownIn(chain, id, n), n]));
  const its = of(moved), parts = of(placed), own = ownIn(chain, id);
  const file = (/** @type {string} */ url) => ({ url, name: nameOf(url), ...(its.has(url) ? { own: its.get(url) } : {}), ...(parts.has(url) ? { placed: parts.get(url) } : {}) });
  if (!layer && !p.layers.length) return { first: [], then: [...(p.input ? [file(p.input)] : []), ...(p.output ? [file(p.output)] : []), ...p.after.map(file)] };
  /** @type {MovedFile[]} */
  const layers = own || !(moved.has(1) || placed.includes(1)) ? p.layers.map(file)
    : withIn(p.layers, ownLayer(id)).map((url) => (p.layers.includes(url) ? file(url) : { name: nameOf(url), own: 1, ...(placed.includes(1) ? { placed: 1 } : {}) }));
  const output = p.output ? file(p.output) : { standard: nameOf(OUTPUT), name: nameOf(OUTPUT) };
  /* footage that is not ordinary video, into the picture its own output makes of it: from there on it is ordinary video */
  const developed = p.input && nameOf(p.input) !== nameOf(SDR_INPUT) && p.output && nameOf(p.output) === nameOf(OUTPUT);
  const input = p.input && !developed ? file(p.input) : { standard: nameOf(SDR_INPUT), name: nameOf(SDR_INPUT) };
  return { first: developed ? [/** @type {string} */ (p.input), /** @type {string} */ (p.output)] : [], then: [input, ...layers, output, ...p.after.map(file)] };
}

/** The canonical color chain ordering contract across `--of-lut` files and intra-layer ops. */
export const CHAIN_ORDER_CONTRACT = Object.freeze({
  parts: Object.freeze(['input', 'layers', 'output', 'after']),
  afterOrder: Object.freeze(['filter-*.ctf', 'looks/luts/*.cube']),
  inputPattern: 'in-*.ctf',
  outputPattern: 'out-*.ctf',
  layerOrderRule: 'layer op order fixed by LAYER_OP_ORDER in adjust.mjs; chain file order fixed by --of-lut',
});

/**
 * Checks whether a `--of-lut` chain follows `CHAIN_ORDER_CONTRACT` (`input? -> layer* -> output? -> screen*`,
 * with `filter-*.ctf` before `looks/luts/*.cube` inside the screen phase). Returns a list of violations (empty = valid).
 * @param {readonly string[]} chain
 * @returns {string[]}
 */
export function chainOrderIssues(chain) {
  /** @type {string[]} */
  const issues = [];
  let inputs = 0;
  let outputs = 0;
  let seenOutput = false;
  let seenScreen = false;
  let seenImportedLut = false;
  let reportedLayerAfterOutput = false;
  let reportedLayerAfterScreen = false;
  let reportedOutputAfterScreen = false;
  let reportedLutBeforeFilter = false;
  for (let i = 0; i < chain.length; i++) {
    const u = chain[i];
    const role = roleOf(u);
    if (role === 'input') {
      inputs++;
      if (i > 0) issues.push(`input transform '${u}' must be at index 0`);
    } else if (role === 'output') {
      outputs++;
      if (seenScreen && !reportedOutputAfterScreen) {
        reportedOutputAfterScreen = true;
        issues.push(`output transform '${u}' must come before screen transforms`);
      }
      seenOutput = true;
    } else if (role === 'layer') {
      if (seenOutput && !reportedLayerAfterOutput) {
        reportedLayerAfterOutput = true;
        issues.push(`layer transform '${u}' must come before output`);
      } else if (seenScreen && !reportedLayerAfterScreen) {
        reportedLayerAfterScreen = true;
        issues.push(`layer transform '${u}' must come before screen transforms`);
      }
    } else if (role === 'screen') {
      seenScreen = true;
      const base = u.split(/[?#]/)[0].split('/').pop() ?? '';
      if (isImportedLut(u)) {
        seenImportedLut = true;
      } else if (/^filter-[^/]+\.ctf$/i.test(base) && seenImportedLut && !reportedLutBeforeFilter) {
        reportedLutBeforeFilter = true;
        issues.push('imported LUT must come after filter-*.ctf');
      }
    }
  }
  if (inputs > 1) issues.push(`chain has ${inputs} input transforms (at most 1 allowed)`);
  if (outputs > 1) issues.push(`chain has ${outputs} output transforms (at most 1 allowed)`);
  return issues;
}

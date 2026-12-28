// @ts-check
/**
 * The person's brands as they are kept on this computer (品牌 in the Library): a logo, colors, letters, how a film of it
 * opens and ends, its mark in a corner, its captions and name straps, a voice and a piece of music. One folder each in
 * their Assets (locations.mjs assetFolder): `brand.json`, and in `files/` its logo and an opening or ending filmed by the
 * person. `worn.json` beside them names the one that new films wear.
 *
 * Only read here, by Studio (studio/server brands.mjs, which makes and changes them) and by the desktop app, which tells
 * an agent of them (apps/desktop agent-context.mjs). How each part is drawn is brand-pages.mjs.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BRAND_LASTS, BRAND_PARTS, BRAND_WAYS, brandInks, captionLook, HEX, INKS_MOST } from './brand-pages.mjs';
import { assetFolder } from './locations.mjs';
import { roleOf, roleVoice, voiceFlags } from './roles.mjs';

/**
 * @typedef {import('./brand-pages.mjs').BrandLook} BrandLook @typedef {import('./brand-pages.mjs').BrandPart} BrandPart
 * @typedef {import('./brand-pages.mjs').Ink} Ink @typedef {import('./brand-pages.mjs').Letters} Letters
 * @typedef {import('./brand-pages.mjs').Mark} Mark @typedef {import('./roles.mjs').RoleVoice} Voice
 * @typedef {{ path: string, name: string }} BrandMusic  a piece of the library's (`openfilm/…`), or one's own (`saved/…`)
 * @typedef {BrandLook & { site?: string, films?: { opening?: string, ending?: string }, voice?: Voice, music?: BrandMusic, of?: string, created: number }} KeptBrand
 *   as brand.json has it. `site`: the address it was read from; `films`: an opening or ending of one's own, in place of the drawn one;
 *   `of`: the ready-made one it was added from
 */

export const BRAND_ID = /^[a-z0-9-]{1,80}$/;
export const BRAND_FILE = /^[a-z]{1,20}-\d{1,6}\.(svg|png|jpg|webp|mp4|mov|m4v|webm)$/;
export const BRAND_FILMS = /** @type {const} */ (['opening', 'ending']);

/** Where they are kept (`home`: the shared Studio home). @param {string} [home] */
export const brandsFolder = (home) => assetFolder('brands', home);
const text = (/** @type {unknown} */ v, /** @type {number} */ max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').trim().slice(0, max) : '');
const object = (/** @type {unknown} */ v) => /** @type {Record<string, unknown>} */ (v && typeof v === 'object' ? v : {});

/** Its colors, each once. @param {unknown} v @returns {Ink[]} */
export function keptInks(v) {
  const seen = new Set();
  return (Array.isArray(v) ? v : []).flatMap((one) => {
    const hex = String(object(one).hex ?? '').toLowerCase();
    if (!HEX.test(hex) || seen.has(hex)) return [];
    seen.add(hex);
    const name = text(object(one).name, 24);
    return [{ hex, ...(name ? { name } : {}) }];
  }).slice(0, INKS_MOST);
}
/** @param {unknown} v @returns {Letters | undefined} */
export function keptLetters(v) {
  const family = text(object(v).family, 80).replace(/["'\\<>{};]/g, '').trim();
  const weight = Math.round(Number(object(v).weight));
  return family ? { family, weight: weight >= 1 && weight <= 1000 ? weight : 400 } : undefined;
}
/** @param {unknown} v @returns {Mark | undefined} */
export function keptMark(v) {
  const { file, clear, edge, ground, ratio, trim } = object(v);
  if (typeof file !== 'string' || !BRAND_FILE.test(file)) return undefined;
  const wide = Number(ratio);
  return { file, ...(typeof clear === 'boolean' ? { clear } : {}), ...(typeof edge === 'string' && HEX.test(edge) ? { edge } : {}), ...(typeof ground === 'string' && HEX.test(ground) ? { ground } : {}), ...(wide > 0.05 && wide < 40 ? { ratio: wide } : {}),
    ...(Array.isArray(trim) && trim.length === 4 && trim.every((n) => typeof n === 'number' && n >= 0 && n < 50) ? { trim } : {}) };
}
/** @param {unknown} v @returns {Partial<Record<BrandPart, string>>} */
export const keptWays = (v) => Object.fromEntries(BRAND_PARTS.flatMap((part) => { const way = object(v)[part]; return typeof way === 'string' && BRAND_WAYS[part].includes(way) ? [[part, way]] : []; }));
/** @param {unknown} v @returns {BrandMusic | undefined} */
export function keptMusic(v) {
  const path = text(object(v).path, 400);
  return /^(?:openfilm|saved)\/[^\\]+$/.test(path) && !path.split('/').includes('..') ? { path, name: text(object(v).name, 120) || path.split('/').at(-1) || path } : undefined;
}

/** The one kept in this folder, or null: none, or one that cannot be read. @param {string} dir @returns {Promise<KeptBrand | null>} */
export async function readKeptBrand(dir) {
  const raw = await readFile(join(dir, 'brand.json'), 'utf8').then((json) => { try { return JSON.parse(json); } catch { return null; } }, () => null);
  const name = text(raw?.name, 60);
  if (!name) return null;
  const [line, site, mark, title, letters, voice, music] = [text(raw.line, 200), text(raw.site, 400), keptMark(raw.mark), keptLetters(raw.title), keptLetters(raw.text), roleVoice(raw.voice), keptMusic(raw.music)];
  const films = Object.fromEntries(BRAND_FILMS.flatMap((part) => { const file = object(raw.films)[part]; return typeof file === 'string' && BRAND_FILE.test(file) ? [[part, file]] : []; }));
  const [ways, of] = [keptWays(raw.ways), roleOf(raw.of)];
  return {
    name, inks: keptInks(raw.inks), ...(line ? { line } : {}), ...(site ? { site } : {}), ...(mark ? { mark } : {}), ...(title ? { title } : {}), ...(letters ? { text: letters } : {}),
    ...(Object.keys(ways).length ? { ways } : {}), ...(Object.keys(films).length ? { films } : {}), ...(voice ? { voice } : {}), ...(music ? { music } : {}), ...(of ? { of } : {}), created: Number(raw.created) || 0,
  };
}

/** Every one kept, the first made first: they stand in a row, and a new one is at its end. @param {string} [home] @returns {Promise<(KeptBrand & { id: string })[]>} */
export async function keptBrands(home) {
  const folder = brandsFolder(home);
  const all = await Promise.all((await readdir(folder).catch(() => /** @type {string[]} */ ([]))).filter((id) => BRAND_ID.test(id))
    .map(async (id) => { const kept = await readKeptBrand(join(folder, id)); return kept && { ...kept, id }; }));
  return all.filter((brand) => brand !== null).sort((a, b) => a.created - b.created);
}
/** Which one new films wear; null: none. @param {string} [home] @returns {Promise<string | null>} */
export async function wornBrand(home) {
  const id = await readFile(join(brandsFolder(home), 'worn.json'), 'utf8').then((json) => object(JSON.parse(json)).id, () => null).catch(() => null);
  return typeof id === 'string' && BRAND_ID.test(id) ? id : null;
}

/** Each part's file in a project, but for its music's. @typedef {{ logo?: string, opening?: string, ending?: string, corner?: string, strap?: string, music?: string }} BrandFiles */

/**
 * What a film of it keeps to, as it is written into the project beside its files and told to an agent.
 * @param {KeptBrand} brand @param {BrandFiles} files where each part is in the project @returns {string}
 */
export function brandNote(brand, files) {
  const { main, onMain } = brandInks(brand);
  const letters = (/** @type {Letters} */ one) => `${one.family} ${one.weight}`;
  const seconds = (/** @type {'opening' | 'ending' | 'strap'} */ part, /** @type {string | undefined} */ film) => (film && !film.endsWith('.html') ? '' : ` (${BRAND_LASTS[part]} s)`);
  return [
    `# ${brand.name}`, '',
    'How films of this brand look. What is made for one keeps to this, unless the person says otherwise.', '',
    ...(files.logo ? [`- Its logo: \`${files.logo}\`. As it is: never redrawn, recolored or stretched.`] : []),
    ...(brand.inks.length ? [`- Its colors: ${brand.inks.map((ink, i) => `${ink.hex}${ink.name ? ` ${ink.name}` : ''}${i ? '' : ' (the main one)'}`).join(', ')}. Words on ${main} are ${onMain}.`] : []),
    ...(brand.title || brand.text ? [`- Its letters: ${[...(brand.title ? [`titles in ${letters(brand.title)}`] : []), ...(brand.text ? [`everything else in ${letters(brand.text)}`] : [])].join(', ')}.`] : []),
    ...(files.opening ? [`- It opens with \`${files.opening}\`${seconds('opening', files.opening)}${files.opening.endsWith('.html') ? ', over the start of the first shot: what is not drawn in it is clear' : ''}.`] : []),
    ...(files.ending ? [`- It ends with \`${files.ending}\`${seconds('ending', files.ending)}${files.ending.endsWith('.html') && brand.ways?.ending === 'over' ? ', over the end of the last shot' : ', after the last shot'}.`] : []),
    ...(files.corner ? [`- \`${files.corner}\` is on top of the picture from the opening's end to the ending's start.`] : []),
    ...(files.strap ? [`- When somebody is first seen speaking, their name: \`${files.strap}?name=<name>&role=<what they do>\`${seconds('strap', files.strap)}.`] : []),
    `- Captions, in the STYLE of the caption file: \`::cue { ${captionLook(brand)} }\``,
    ...(brand.voice ? [`- Spoken by the voice ${JSON.stringify(brand.voice.name)}: \`openfilm media get tts ${voiceFlags(brand.voice)}\`.`] : []),
    ...(files.music ? [`- Its music: \`${files.music}\`.`] : []),
    '',
  ].join('\n');
}

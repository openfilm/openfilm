// @ts-check
/**
 * The person's roles as they are kept on this computer: the people, things and places that come back in their films,
 * one folder each in their Assets (locations.mjs assetFolder; the canvas plugin's subjects are the same ones). Only
 * read here, by Studio (studio/server roles.mjs, which makes and changes them) and by the desktop app, which tells an
 * agent whom the person means by a name (apps/desktop agent-context.mjs).
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assetFolder } from './locations.mjs';
import { FACT_KEYS, LOOKS_MOST, VIEWS } from './role-parts.mjs';

/**
 * @typedef {'person' | 'object' | 'place'} RoleKind
 * @typedef {'product' | 'style' | 'other' | 'avatar'} RoleSubtype
 * @typedef {'face' | 'body' | 'expressions' | 'turnaround' | 'other'} PictureRole  what a picture of it shows
 * @typedef {{ key: string, name: string }} RoleVoice  a voice of the library (`voice:<service>/<id>`) or one's own (`my:<uid>`)
 * @typedef {{ name: string, kind: RoleKind, subtype?: RoleSubtype, about?: string, real?: boolean, drawn?: boolean, voice?: RoleVoice, created: number,
 *   note?: string, looks?: { id: string, name: string }[], inks?: string[], facts?: Record<string, string>, of?: string,
 *   pictures: KeptPicture[] }} KeptRole  as character.json has it. `real`: its pictures are photos of someone, who agreed
 *   to it; `drawn`: they were drawn for it; `looks`: another coat, another hour, another state of it (role-parts.mjs);
 *   `inks`: the colors it is made of; `facts`: what else is to be kept to (whose it is, its size, what is written on it); `of`: the ready-made one it was added from
 * @typedef {{ role: PictureRole, file: string, view?: string, look?: string, name?: string, cut?: string, half?: boolean, plain?: boolean, ratio?: number }} KeptPicture
 *   `view`: what it shows; `look`: the look it is of; `cut`: what it is of on its own, without the ground behind it
 *   (`half`: only its upper part; `plain`: shown with its ground all the same); `ratio`: its width by its height, 0: not known
 */

export const ROLE_KINDS = /** @type {readonly RoleKind[]} */ (['person', 'object', 'place']);
export const PICTURE_ROLES = /** @type {readonly PictureRole[]} */ (['face', 'body', 'expressions', 'turnaround', 'other']);
export const ROLE_ID = /^[a-z0-9-]{1,80}$/;
export const ROLE_FILE = /^[a-z0-9-]{1,40}\.(png|jpe?g|webp)$/;
const VOICE = /^(?:voice:[a-z0-9-]{1,40}\/.{1,160}|my:[\w-]{1,80})$/;

/** Where they are kept (`home`: the shared Studio home). @param {string} [home] */
export const rolesFolder = (home) => assetFolder('subjects', home);
/** Its kind; one not known (or from before there were kinds) is a person. @param {unknown} v */
export const roleKind = (v) => ROLE_KINDS.find((kind) => kind === v) ?? 'person';
/** Keep the original three kinds for canvas, agent and generation compatibility.
 * @param {RoleKind} kind @param {unknown} value @returns {{subtype?: RoleSubtype}} */
export function roleSubtype(kind, value) {
  if (kind === 'person' && value === 'avatar') return { subtype: value };
  if (kind === 'object' && (value === 'product' || value === 'style' || value === 'other')) return { subtype: value };
  return {};
}
/** @param {unknown} v @returns {RoleVoice | undefined} */
export function roleVoice(v) {
  const { key, name } = /** @type {{ key?: unknown, name?: unknown }} */ (v && typeof v === 'object' ? v : {});
  return typeof key === 'string' && VOICE.test(key) ? { key, name: String(name ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || key } : undefined;
}

const LOOK_ID = /^[a-z0-9]{1,16}$/;
const SHOWN = new Set(Object.values(VIEWS).flat());
const words = (/** @type {unknown} */ v, /** @type {number} */ max) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
/** Its looks as they are kept: each once, each with a name. @param {unknown} v */
export function roleLooks(v) {
  /** @type {{ id: string, name: string }[]} */
  const looks = [];
  for (const one of Array.isArray(v) ? v : []) {
    const [id, name] = [String(one?.id ?? ''), words(one?.name, 40)];
    if (LOOK_ID.test(id) && name && !looks.some((had) => had.id === id) && looks.length < LOOKS_MOST) looks.push({ id, name });
  }
  return looks;
}
/** Which ready-made one it was added from: the Community's, or the app's own. @param {unknown} v */
export const roleOf = (v) => (typeof v === 'string' && /^[\w:@./-]{1,120}$/.test(v) ? v : '');
/** @param {unknown} v @returns {string[]} */
export const roleInks = (v) => [...new Set((Array.isArray(v) ? v : []).map((hex) => String(hex).toLowerCase()).filter((hex) => /^#[0-9a-f]{6}$/.test(hex)))].slice(0, 8);
/** @param {unknown} v @returns {Record<string, string>} */
export function roleFacts(v) {
  const given = /** @type {Record<string, unknown>} */ (v && typeof v === 'object' ? v : {});
  return Object.fromEntries(FACT_KEYS.flatMap((key) => { const said = words(given[key], 200); return said ? [[key, said]] : []; }));
}
/** What is said of a picture, as it is kept. @param {any} p @returns {Omit<KeptPicture, 'role' | 'file'>} */
export function pictureSays(p) {
  const name = words(p?.name, 40);
  return {
    ...(SHOWN.has(p?.view) ? { view: p.view } : {}), ...(typeof p?.look === 'string' && LOOK_ID.test(p.look) ? { look: p.look } : {}), ...(name ? { name } : {}),
    ...(typeof p?.cut === 'string' && ROLE_FILE.test(p.cut) ? { cut: p.cut } : {}), ...(p?.half === true ? { half: true } : {}), ...(p?.plain === true ? { plain: true } : {}),
    ...(typeof p?.ratio === 'number' && p.ratio >= 0 && p.ratio < 40 ? { ratio: p.ratio } : {}),
  };
}

const shell = (/** @type {string} */ word) => (/^[\w./:@+-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);
/** How a kept voice is asked for on a command line. @param {RoleVoice} voice */
export const voiceFlags = ({ key }) => {
  if (key.startsWith('my:')) return `--voice ${shell(key)}`;
  const at = key.indexOf('/');
  return `--voice ${shell(key.slice(at + 1))} --via ${key.slice('voice:'.length, at)}`;
};

/** The one kept in this folder, or null: none, or one that cannot be read. @param {string} dir @returns {Promise<KeptRole | null>} */
export async function readKeptRole(dir) {
  const raw = await readFile(join(dir, 'character.json'), 'utf8').then((text) => { try { return JSON.parse(text); } catch { return null; } }, () => null);
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) return null;
  const voice = roleVoice(raw.voice);
  const kind = roleKind(raw.kind);
  const [looks, inks, facts, note, of] = [roleLooks(raw.looks), roleInks(raw.inks), roleFacts(raw.facts), words(raw.note, 400), roleOf(raw.of)];
  return {
    name: raw.name, kind, ...roleSubtype(kind, raw.subtype), ...(typeof raw.about === 'string' && raw.about ? { about: raw.about } : {}),
    ...(raw.real === true ? { real: true } : {}), ...(raw.drawn === true ? { drawn: true } : {}), ...(voice ? { voice } : {}), created: Number(raw.created) || 0,
    ...(note ? { note } : {}), ...(looks.length ? { looks } : {}), ...(inks.length ? { inks } : {}), ...(Object.keys(facts).length ? { facts } : {}), ...(of ? { of } : {}),
    pictures: (Array.isArray(raw.pictures) ? raw.pictures : []).filter((/** @type {any} */ p) => p && PICTURE_ROLES.includes(p.role) && ROLE_FILE.test(String(p.file)))
      .map((/** @type {any} */ p) => ({ role: p.role, file: p.file, ...pictureSays(p) })),
  };
}

/** Every one kept, the latest first. @param {string} [home] @returns {Promise<(KeptRole & { id: string })[]>} */
export async function keptRoles(home) {
  const folder = rolesFolder(home);
  const all = await Promise.all((await readdir(folder).catch(() => /** @type {string[]} */ ([]))).filter((id) => ROLE_ID.test(id))
    .map(async (id) => { const kept = await readKeptRole(join(folder, id)); return kept && { ...kept, id }; }));
  return all.filter((role) => role !== null).sort((a, b) => b.created - a.created);
}

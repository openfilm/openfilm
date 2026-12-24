// @ts-check
/**
 * The person's roles as they are kept on this computer: the people, things and places that come back in their films,
 * one folder each in the shared Studio home's `canvas-characters/` (the canvas plugin's subjects are the same ones). Only
 * read here, by Studio (studio/server roles.mjs, which makes and changes them) and by the desktop app, which tells an
 * agent whom the person means by a name (apps/desktop agent-context.mjs).
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sharedHome } from './locations.mjs';

/**
 * @typedef {'person' | 'object' | 'place'} RoleKind
 * @typedef {'face' | 'body' | 'expressions' | 'turnaround' | 'other'} PictureRole  what a picture of it shows
 * @typedef {{ key: string, name: string }} RoleVoice  a voice of the library (`voice:<service>/<id>`) or one's own (`my:<uid>`)
 * @typedef {{ name: string, kind: RoleKind, about?: string, real?: boolean, drawn?: boolean, voice?: RoleVoice, created: number,
 *   pictures: { role: PictureRole, file: string }[] }} KeptRole  as character.json has it. `real`: its pictures are
 *   photos of someone, who agreed to it; `drawn`: they were drawn for it
 */

export const ROLE_KINDS = /** @type {readonly RoleKind[]} */ (['person', 'object', 'place']);
export const PICTURE_ROLES = /** @type {readonly PictureRole[]} */ (['face', 'body', 'expressions', 'turnaround', 'other']);
export const ROLE_ID = /^[a-z0-9-]{1,80}$/;
export const ROLE_FILE = /^[a-z0-9-]{1,40}\.(png|jpe?g|webp)$/;
const VOICE = /^(?:voice:[a-z0-9-]{1,40}\/.{1,160}|my:[\w-]{1,80})$/;

/** Where they are kept. @param {string} [home] */
export const rolesFolder = (home = sharedHome()) => join(home, 'canvas-characters');
/** Its kind; one not known (or from before there were kinds) is a person. @param {unknown} v */
export const roleKind = (v) => ROLE_KINDS.find((kind) => kind === v) ?? 'person';
/** @param {unknown} v @returns {RoleVoice | undefined} */
export function roleVoice(v) {
  const { key, name } = /** @type {{ key?: unknown, name?: unknown }} */ (v && typeof v === 'object' ? v : {});
  return typeof key === 'string' && VOICE.test(key) ? { key, name: String(name ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || key } : undefined;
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
  return {
    name: raw.name, kind: roleKind(raw.kind), ...(typeof raw.about === 'string' && raw.about ? { about: raw.about } : {}),
    ...(raw.real === true ? { real: true } : {}), ...(raw.drawn === true ? { drawn: true } : {}), ...(voice ? { voice } : {}), created: Number(raw.created) || 0,
    pictures: (Array.isArray(raw.pictures) ? raw.pictures : []).filter((/** @type {any} */ p) => p && PICTURE_ROLES.includes(p.role) && ROLE_FILE.test(String(p.file))),
  };
}

/** Every one kept, the latest first. @param {string} [home] @returns {Promise<(KeptRole & { id: string })[]>} */
export async function keptRoles(home) {
  const folder = rolesFolder(home);
  const all = await Promise.all((await readdir(folder).catch(() => /** @type {string[]} */ ([]))).filter((id) => ROLE_ID.test(id))
    .map(async (id) => { const kept = await readKeptRole(join(folder, id)); return kept && { ...kept, id }; }));
  return all.filter((role) => role !== null).sort((a, b) => b.created - a.created);
}

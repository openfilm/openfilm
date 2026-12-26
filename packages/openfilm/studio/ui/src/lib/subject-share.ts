/**
 * A subject as it goes to the Community, and back: a pack of pictures, one item each. What a picture shows is said by its
 * tags (`subject`, `subject-<type>`, `view-<view>`, `look-<n>`), its title is the name of that face or pose, and what is
 * known of the subject (its age, its voice, its colors) is written after the line about each picture, `key: value` with
 * a bar between them, as much as each has room for. Read back it is the subject it was. Nothing here asks a service.
 */
import type { ShareSource } from './community-share.ts';
import type { Brand } from './library-brands.ts';
import type { ReadyMade, Role, RoleLook, RolePicture, SubjectType } from './library-roles.ts';
import { FACTS, looksOf, subjectOf, VIEWS } from '../../../../src/role-parts.mjs';

/** What the Community takes: how long a pack's and an item's names may be, and a line about one. */
const PACK_MOST = 30;
const ABOUT_MOST = 300;
const ABOUT_LEAST = 10;
const BAR = ' | ';
export const SUBJECT_TAG = 'subject';
const TYPES: readonly string[] = [...Object.keys(VIEWS), 'brand'];

export interface PackedItem { path: string; name: string; title: string; about: string; tags: string[]; source: ShareSource }
export interface Packed { pack: { name: string; title: string; about: string; cover: string }; items: PackedItem[] }
export interface Said { title: string; about: string; source: ShareSource }

/** What it is called in the Community: a word of its name, and what makes its id its own, so shared again it is its next version. */
export function packName(id: string): string {
  const [, head = '', tail = id] = /^(.*?)-?([a-z0-9]+)$/.exec(id.toLowerCase()) ?? [];
  const end = tail.slice(-12);
  const room = PACK_MOST - SUBJECT_TAG.length - end.length - 2;
  const word = head.replace(/[^a-z0-9]+/g, '-').slice(0, Math.max(0, room)).replace(/^-+|-+$/g, '');
  return [SUBJECT_TAG, word, end].filter(Boolean).join('-');
}

const plain = (value: string): string => value.replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim();
/** Lines about each of `heads`, with what is known laid out over them; what no picture has room for is left out, the last first. */
export function laidOut(heads: readonly string[], known: readonly (readonly [key: string, value: string])[]): string[] {
  const lines = heads.map((head) => plain(head).slice(0, 90));
  for (const [key, value] of known) {
    const said = plain(value);
    if (!said) continue;
    const at = lines.findIndex((line) => line.length + BAR.length + key.length + 2 + said.length <= ABOUT_MOST);
    if (at >= 0) lines[at] += `${BAR}${key}: ${said}`;
  }
  return lines.map((line) => (line.length >= ABOUT_LEAST ? line : `${line} · OpenFilm`));
}
/** What was laid out over them, by its key. */
export function readOut(lines: readonly string[]): Map<string, string> {
  const known = new Map<string, string>();
  for (const line of lines) for (const part of line.split(BAR).slice(1)) {
    const [, key, value] = /^([a-z][a-z0-9 ]{0,20}): (.+)$/s.exec(part.trim()) ?? [];
    if (key && value && !known.has(key)) known.set(key, value.trim());
  }
  return known;
}
const two = (n: number): string => String(n).padStart(2, '0');

/** `files`: copies of its pictures in the library, in their order (roleActions.toShare). `word`: what a view is called. */
export function packOfRole(role: Role, files: readonly { file: string; path: string }[], said: Said, word: (view: string) => string): Packed {
  const type = subjectOf(role);
  const looks = looksOf(role);
  const at = new Map(looks.flatMap((look, n) => look.pictures.map((one) => [one.file, { n: n + 1, view: one.shows }] as const)));
  const of = new Map(role.pictures.map((one) => [one.file, one]));
  const name = packName(role.id);
  const known: [string, string][] = [
    ...Object.entries(role.facts ?? {}),
    ...(role.voice ? [['voice', `${role.voice.name} <${role.voice.key}>`] as [string, string]] : []),
    ...(looks.length > 1 ? looks.map((look, n): [string, string] => [`look ${n + 1}`, look.name]) : []),
    ...(role.inks?.length ? [['inks', role.inks.join(' ')] as [string, string]] : []),
  ];
  const there = files.filter(({ file }) => of.has(file));
  const titles = there.map(({ file }) => { const view = at.get(file)?.view ?? ''; return of.get(file)!.name || [said.title, view && word(view)].filter(Boolean).join(' '); });
  const abouts = laidOut(there.map((_, i) => `${said.title} · ${titles[i]}`), known);
  return {
    pack: { name, title: said.title, about: said.about, cover: there[0]?.path ?? '' },
    items: there.map(({ file, path }, i): PackedItem => {
      const { n = 1, view = '' } = at.get(file) ?? {};
      return { path, name: `${name}-${two(i + 1)}`, title: titles[i]!.slice(0, 60), about: abouts[i]!, source: said.source,
        tags: [SUBJECT_TAG, `${SUBJECT_TAG}-${type}`, ...(view ? [`view-${view}`] : []), ...(looks.length > 1 ? [`look-${n}`] : []), ...(of.get(file)!.name ? ['named'] : [])] };
    }),
  };
}

/** A brand: its logo, or a card of it drawn where it has none (`drawn`), and what is known of it beside that. */
export function packOfBrand(brand: Brand, path: string, drawn: boolean, said: Said): Packed {
  const name = packName(brand.id);
  const known: [string, string][] = [
    ['line', brand.line?.split('\n')[0]?.slice(0, 80) ?? ''], ['inks', brand.inks.map(({ hex, name: called }) => [hex, called].filter(Boolean).join(' ')).join(', ')],
    ['title', brand.title ? `${brand.title.family} ${brand.title.weight}` : ''], ['text', brand.text ? `${brand.text.family} ${brand.text.weight}` : ''],
    ['voice', brand.voice && !brand.voice.key.startsWith('my:') ? `${brand.voice.name} <${brand.voice.key}>` : ''],
  ];
  return {
    pack: { name, title: said.title, about: said.about, cover: path },
    items: [{ path, name: `${name}-01`, title: said.title, about: laidOut([said.title], known)[0]!, source: said.source, tags: [SUBJECT_TAG, `${SUBJECT_TAG}-brand`, drawn ? 'view-card' : 'view-mark'] }],
  };
}

/* ── back ── */

/** One of the Community's, as its catalog lists it. */
export interface Item { id: string; cid?: string | undefined; name: string; about: string; tags: readonly string[]; url: string }
export interface Pack { id: string; name: string; about: string; by: string; license?: string | undefined }

/** What a pack is of, when it is a subject: its type, or `brand`; null: any other pack. */
export function subjectOfPack(items: readonly Pick<Item, 'tags'>[]): SubjectType | 'brand' | null {
  const type = items[0]?.tags.includes(SUBJECT_TAG) ? items[0].tags.find((tag) => tag.startsWith(`${SUBJECT_TAG}-`))?.slice(SUBJECT_TAG.length + 1) : undefined;
  return type && TYPES.includes(type) ? type as SubjectType | 'brand' : null;
}
export const readyId = (pack: string): string => `ready:${pack}`;
const voiceOf = (said: string | undefined): Role['voice'] => { const [, name, key] = /^(.*) <(voice:[^>]+)>$/.exec(said ?? '') ?? []; return key ? { key, name: name || key } : undefined; };
const HEX = /^#[0-9a-f]{6}$/i;
const inOrder = (items: readonly Item[]): readonly Item[] => [...items].sort((a, b) => (a.cid ?? a.id).localeCompare(b.cid ?? b.id, 'en', { numeric: true }));

export function roleOfPack(pack: Pack, given: readonly Item[]): Role | null {
  const type = subjectOfPack(given);
  if (!type || type === 'brand') return null;
  const items = inOrder(given);
  const known = readOut(items.map(({ about }) => about));
  const looks: RoleLook[] = [...known].flatMap(([key, name]) => { const n = /^look (\d+)$/.exec(key)?.[1]; return n ? [{ id: `l${n}`, name: name.slice(0, 40) }] : []; });
  const facts = Object.fromEntries(FACTS[type].flatMap((key) => (known.has(key) ? [[key, known.get(key)!]] : [])));
  const inks = (known.get('inks') ?? '').split(/[\s,]+/).filter((hex) => HEX.test(hex)).map((hex) => hex.toLowerCase());
  const voice = voiceOf(known.get('voice'));
  const kind = type === 'person' || type === 'place' || type === 'object' ? type : type === 'avatar' ? 'person' : 'object';
  const ready: ReadyMade = { by: pack.by, pack: pack.id, ...(pack.license ? { license: pack.license } : {}), items: items.map(({ id }) => id) };
  return {
    id: readyId(pack.id), name: pack.name, kind, ...(type !== kind ? { subtype: type as Role['subtype'] } : {}), about: pack.about, created: 0, ready,
    ...(voice ? { voice } : {}), ...(looks.length > 1 ? { looks } : {}), ...(inks.length ? { inks } : {}), ...(Object.keys(facts).length ? { facts } : {}), ...(known.has('note') ? { note: known.get('note')! } : {}),
    pictures: items.map((item, i): RolePicture => {
      const [view, look] = [item.tags.find((tag) => tag.startsWith('view-'))?.slice(5), item.tags.find((tag) => tag.startsWith('look-'))?.slice(5)];
      return { role: i ? 'other' : 'face', file: item.id, url: item.url, ...(view && VIEWS[type].includes(view) ? { view } : {}), ...(look && looks.length > 1 ? { look: `l${look}` } : {}), ...(item.tags.includes('named') ? { name: item.name.slice(0, 40) } : {}) };
    }),
  };
}

const lettersOf = (said: string | undefined): Brand['title'] => { const [, family, weight] = /^(.+) (\d{3})$/.exec(said ?? '') ?? []; return family ? { family, weight: Number(weight) } : undefined; };
export function brandOfPack(pack: Pack, given: readonly Item[]): Brand | null {
  if (subjectOfPack(given) !== 'brand') return null;
  const items = inOrder(given);
  const known = readOut(items.map(({ about }) => about));
  const mark = items.find(({ tags }) => tags.includes('view-mark'));
  const [title, text, voice, line] = [lettersOf(known.get('title')), lettersOf(known.get('text')), voiceOf(known.get('voice')), known.get('line')];
  return {
    id: readyId(pack.id), name: pack.name, created: 0, ready: { by: pack.by, pack: pack.id, ...(pack.license ? { license: pack.license } : {}), items: mark ? [mark.id] : [] },
    inks: (known.get('inks') ?? '').split(/,\s*/).flatMap((one) => { const [hex = '', ...name] = one.trim().split(' '); return HEX.test(hex) ? [{ hex: hex.toLowerCase(), ...(name.length ? { name: name.join(' ') } : {}) }] : []; }),
    ...(line ? { line } : {}), ...(mark ? { mark: { file: mark.url } } : {}), ...(title ? { title } : {}), ...(text ? { text } : {}), ...(voice ? { voice } : {}),
  } as Brand;
}

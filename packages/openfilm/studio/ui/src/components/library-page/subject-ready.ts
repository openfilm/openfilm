/**
 * The ready-made ones of every kind: those that come with OpenFilm (subject-samples) and those the Community has
 * (lib/subject-share reads them back from its packs). They are looked at like one's own, and are nobody's until ＋ makes
 * a copy among one's own, which remembers whose it was (`of`). ＋ pressed again, a ✓ by then, takes that copy out.
 */
import * as React from 'react';
import type { Language } from '@/i18n';
import { useLanguage } from '@/i18n';
import { brandActions, brandsNow, useBrands, type Brand } from '@/lib/library-brands';
import { useLibraryIndex, libraryUrl, type LibraryIndex, type LibraryItem } from '@/lib/library';
import { roleActions, rolesNow, subjectFields, subjectType, useRoles, type NewRole, type Role, type RolePicture, type SubjectType } from '@/lib/library-roles';
import { say, sayError } from '@/lib/library-undo';
import { brandOfPack, readyId, roleOfPack, SUBJECT_TAG, type Item, type Pack } from '@/lib/subject-share';
import { cell } from './cell';
import { roleTrouble, wordsIn } from './subject-acts';
import { BRANDS, SAMPLES, type Said, type Sample } from './subject-samples';
import { choices, subjectWord } from '@/i18n/subject-pages';

export const OPENFILM = 'openfilm';
export const isReady = (thing: Pick<Role | Brand, 'ready'>): boolean => Boolean(thing.ready);
/** Whose the one was that it was added from; '': it was not added. */
export const makerOf = (thing: Pick<Role | Brand, 'of' | 'ready'>): string => thing.ready?.by ?? /^ready:([^/]+)\//.exec(thing.of ?? '')?.[1] ?? '';

/* ── those that come with OpenFilm ── */

const AT: Readonly<Record<Language, number>> = { en: 0, 'zh-CN': 1, ja: 2, ko: 3, es: 4 };
type Pictured = RolePicture & { empty?: string };
const edges = (of: string): [number, number, number, number] => of.split(' ').map((edge) => Number.parseFloat(edge) / 100) as [number, number, number, number];
/** Every one of these pictures is 16:9; a portrait of a talking head is 3:4. */
function shapeOf(src: string, of?: string): number {
  const whole = /\.webp/.test(src) ? 16 / 9 : 3 / 4;
  if (!of) return whole;
  const [top, right, bottom, left] = edges(of);
  return whole * (1 - left - right) / (1 - top - bottom);
}
function sampleRole(type: SubjectType, { id, sort, name, about, facts, voice, inks, pictures }: Sample, lang: Language): Role {
  const said = (words: Said | string) => (typeof words === 'string' ? words : words[AT[lang]]!);
  return {
    id: readyId(`${OPENFILM}/${id}`), name: said(name), ...subjectFields(type) as Pick<Role, 'kind' | 'subtype'>, created: 0, drawn: true, ready: { by: OPENFILM, sort, license: 'CC0-1.0' },
    ...(about ? { about: said(about) } : {}), ...(voice ? { voice } : {}), ...(inks ? { inks: [...inks] } : {}),
    ...(facts ? { facts: Object.fromEntries(Object.entries(facts).map(([key, value]) => [key, said(value)])) } : {}),
    pictures: pictures.map(({ src, view, of, alone, face, name: called }, at): Pictured => {
      const word = face === undefined ? called && said(called) : choices(subjectWord(lang, 'faceNames'))[face];
      return { role: 'other', file: `${at}`, url: src, ratio: shapeOf(src, of), ...(view ? { view } : {}), ...(word ? { name: word } : {}), ...(of ? { empty: of } : {}), ...(alone ? { cut: src, cutUrl: src } : {}), ...(alone === 'half' ? { half: true } : {}) };
    }),
  };
}
const made = new Map<string, readonly Role[]>();
function samplesOf(type: SubjectType, lang: Language): readonly Role[] {
  const key = `${type}:${lang}`;
  const had = made.get(key) ?? SAMPLES[type].map((one) => sampleRole(type, one, lang));
  made.set(key, had);
  return had;
}
const madeBrands = new Map<Language, readonly Brand[]>();
function sampleBrands(lang: Language): readonly Brand[] {
  const had = madeBrands.get(lang) ?? BRANDS.map(({ id, name, line, inks, ...letters }): Brand => ({ id: readyId(`${OPENFILM}/${id}`), name: name[AT[lang]]!, line: line[AT[lang]]!, inks: inks.map((hex) => ({ hex })), ...letters, created: 0, ready: { by: OPENFILM } }) as Brand);
  madeBrands.set(lang, had);
  return had;
}

/* ── those the Community has ── */

const plain = (name: LibraryItem['name'], lang: Language): string => name[lang] || name.en || Object.values(name)[0] || '';
const EMPTY = { roles: [] as readonly Role[], brands: [] as readonly Brand[] };
const read = new WeakMap<LibraryIndex, Map<Language, typeof EMPTY>>();
function communityIn(index: LibraryIndex | null, lang: Language): typeof EMPTY {
  if (!index?.packs?.length) return EMPTY;
  const known = read.get(index) ?? new Map<Language, typeof EMPTY>();
  read.set(index, known);
  const had = known.get(lang);
  if (had) return had;
  const subjects = new Map(index.items.filter((one) => one.cat === 'media' && one.tags?.includes(SUBJECT_TAG)).map((one) => [one.id, one]));
  const now = subjects.size ? index.packs.reduce((all, pack) => {
    const items = (pack.items ?? []).flatMap((id) => subjects.get(id) ?? []);
    if (!items.length) return all;
    const of: Pack = { id: pack.id, name: plain(pack.name, lang), about: pack.words?.about?.[lang] || pack.about || '', by: pack.by ?? '', license: pack.license };
    const given = items.map((one): Item => ({ id: one.id, cid: one.cid, name: plain(one.name, lang), about: one.about ?? '', tags: one.tags ?? [], url: libraryUrl(one.id) }));
    const [role, brand] = [roleOfPack(of, given), brandOfPack(of, given)];
    if (role) all.roles.push(role);
    if (brand) all.brands.push(brand);
    return all;
  }, { roles: [] as Role[], brands: [] as Brand[] }) : EMPTY;
  known.set(lang, now);
  return now;
}

/** All there are of a type (`undefined`: of every type), OpenFilm's own first. */
export function useReadyRoles(type?: SubjectType): readonly Role[] {
  const lang = useLanguage();
  const index = useLibraryIndex();
  return React.useMemo(() => {
    const types = type ? [type] : Object.keys(SAMPLES) as SubjectType[];
    const { roles } = communityIn(index, lang);
    return types.flatMap((one) => [...samplesOf(one, lang), ...roles.filter((role) => subjectType(role) === one)]);
  }, [index, lang, type]);
}
export function useReadyBrands(): readonly Brand[] {
  const lang = useLanguage();
  const index = useLibraryIndex();
  return React.useMemo(() => [...sampleBrands(lang), ...communityIn(index, lang).brands], [index, lang]);
}
/** One of them by its id; undefined: that is none of them. */
export function useReadyRole(id: string): Role | undefined {
  const all = useReadyRoles();
  return id.startsWith('ready:') ? all.find((role) => role.id === id) : undefined;
}
export function useReadyBrand(id: string): Brand | undefined {
  const all = useReadyBrands();
  return id.startsWith('ready:') ? all.find((brand) => brand.id === id) : undefined;
}

/* ── made one's own ── */

/** One's own copy of a ready-made one. */
export const useOwnRole = (role: Role): Role | undefined => { const roles = useRoles(); return role.ready ? roles?.find(({ of }) => of === role.id) : undefined; };
export const useOwnBrand = (brand: Brand): Brand | undefined => { const brands = useBrands()?.list; return brand.ready ? brands?.find(({ of }) => of === brand.id) : undefined; };

/**
 * Whether a ready-made one is shown beside one's own: one that was one's own already as the page came up is not there
 * twice; one added while it is looked at stays where it was pressed, with its ✓.
 */
export function useNotTwice(own: readonly { of?: string }[] | null | undefined, at: string): (one: { id: string }) => boolean {
  const then = React.useRef<{ at: string; had: ReadonlySet<string> } | null>(null);
  const now = React.useMemo(() => new Set((own ?? []).flatMap(({ of }) => of ?? [])), [own]);
  if (own && then.current?.at !== at) then.current = { at, had: now };
  const had = then.current?.had;
  return React.useCallback(({ id }) => !(had?.has(id) && now.has(id)), [had, now]);
}

/** A picture of the app's own as the server takes it: what is left of it where only a part is meant. */
async function whole({ url, empty, cut }: Pictured): Promise<string> {
  if (url.startsWith('data:')) return url;
  /* said by its name: Studio may give the page's own files without saying what they are */
  let blob = new Blob([await (await fetch(url)).arrayBuffer()], { type: /\.webp/.test(url) ? 'image/webp' : 'image/jpeg' });
  if (empty && !cut) {
    const [top, right, bottom, left] = edges(empty);
    const { width, height } = await createImageBitmap(blob);
    const part = await createImageBitmap(blob, Math.round(left * width), Math.round(top * height), Math.round((1 - left - right) * width), Math.round((1 - top - bottom) * height));
    const canvas = new OffscreenCanvas(part.width, part.height);
    canvas.getContext('2d')!.drawImage(part, 0, 0);
    blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.92 });
  }
  return new Promise((done, failed) => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.onerror = () => failed(reader.error); reader.readAsDataURL(blob); });
}

const NOBODY: ReadonlySet<string> = new Set();
/** Those on their way to one's own. */
const comingCell = cell<ReadonlySet<string>>(NOBODY, true);
export const useBeingAdded = (id: string): boolean => comingCell.use().has(id);
const waiting = new Map<string, Promise<unknown>>();
/** One at a time, however often it is pressed: the second waits for the first. */
function once<T>(id: string, run: () => Promise<T>): Promise<T> {
  const had = waiting.get(id) as Promise<T> | undefined;
  if (had) return had;
  comingCell.set(new Set([...comingCell.get(), id]));
  const now = run().finally(() => { waiting.delete(id); comingCell.set(new Set([...comingCell.get()].filter((one) => one !== id))); });
  waiting.set(id, now);
  return now;
}

/** One's own copy: the one there is, else made now. One's own is itself. */
export async function ownRole(role: Role): Promise<Role> {
  if (!role.ready) return role;
  const { items } = role.ready;
  return rolesNow().find(({ of }) => of === role.id) ?? once(role.id, async () => {
    const { name, kind, subtype, about, note, voice, facts, looks, inks } = role;
    const says = role.pictures.map(({ view, look, name: called }) => ({ ...(view ? { view } : {}), ...(look ? { look } : {}), ...(called ? { name: called } : {}) }));
    const of: NewRole = { name, kind, subtype: subtype ?? null, of: role.id, says, ...(about ? { about } : {}), ...(note ? { note } : {}), ...(voice ? { voice } : {}), ...(facts ? { facts } : {}), ...(looks ? { looks } : {}), ...(inks?.length ? { inks } : {}), ...(items ? { items } : { images: await Promise.all(role.pictures.map(whole)) }) } as NewRole;
    return roleActions.keep(of);
  });
}
export async function ownBrand(brand: Brand): Promise<Brand> {
  if (!brand.ready) return brand;
  return brandsNow().list.find(({ of }) => of === brand.id) ?? once(brand.id, () => {
    const [item] = brand.ready!.items ?? [];
    return brandActions.keep({ name: brand.name, of: brand.id, inks: brand.inks, ...(brand.line ? { line: brand.line } : {}), ...(brand.title ? { title: brand.title } : {}), ...(brand.text ? { text: brand.text } : {}), ...(item ? { item } : {}) });
  });
}

/** Several at once; how many came. */
export async function addReady(all: readonly (Role | Brand)[]): Promise<number> {
  let n = 0;
  for (const one of all) { try { await ('inks' in one && !('pictures' in one) ? ownBrand(one as Brand) : ownRole(one as Role)); n += 1; } catch { /* the others still come */ } }
  return n;
}

const trouble = (error: unknown, lang: Language, t: (key: string) => string): string => ((error as { code?: string }).code === 'offline' ? wordsIn(lang)('readyOffline') : roleTrouble(error, t));
/** ＋, or ✓ once it is there: put among one's own, or taken out; said, with its way back. */
export async function turnReadyRole(role: Role, lang: Language, t: (key: string) => string, dropped: (role: Role) => Promise<void>): Promise<void> {
  const had = rolesNow().find(({ of }) => of === role.id);
  if (had) { await dropped(had); return; }
  try { const own = await ownRole(role); say(wordsIn(lang)('added', { name: own.name }), { undo: () => roleActions.drop(own.id) }); } catch (error) { sayError(trouble(error, lang, t)); }
}
export async function turnReadyBrand(brand: Brand, lang: Language, t: (key: string) => string, dropped: (brand: Brand) => Promise<void>): Promise<void> {
  const had = brandsNow().list.find(({ of }) => of === brand.id);
  if (had) { await dropped(had); return; }
  try { const own = await ownBrand(brand); say(wordsIn(lang)('added', { name: own.name }), { undo: () => brandActions.drop(own.id) }); } catch (error) { sayError(trouble(error, lang, t)); }
}

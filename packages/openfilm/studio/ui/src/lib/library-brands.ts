/**
 * The person's brands (品牌): what each film of one has in common (studio/server/brands.mjs keeps them,
 * openfilm/src brand-pages.mjs draws them). The list is read once for all who show it, and again as the window comes
 * back or another tab changed it. A logo is looked at here, in the page, as it comes: what is behind it and the colors
 * it is made of are kept with the brand.
 */
import * as React from 'react';
import { api } from '@/api';
import { gatherInks, wayOf, type BrandLook, type BrandPart, type Ink, type Letters, type Mark } from '../../../../src/brand-pages.mjs';
import type { ReadyMade, RoleVoice } from './library-roles';
import { lookAtMark, type Seen } from './look-at-mark';
import { kept } from './sidebar-state';

export type { BrandPart, Ink, Letters, Mark };
/** A piece of the library's (`openfilm/…`) or of one's own (`saved/…`). */
export interface BrandMusic { path: string; name: string }
export interface Brand extends BrandLook {
  id: string;
  /** the web site it was read from */
  site?: string;
  /** an opening or an ending of the person's own, in place of the one drawn */
  films?: { opening?: string; ending?: string };
  voice?: RoleVoice; music?: BrandMusic; created: number;
  /** the ready-made one it was added from */
  of?: string;
  /** a ready-made one, not one's own yet */
  ready?: ReadyMade;
}
export interface Brands { list: readonly Brand[]; /** the one new films wear */ worn: string | null }

/** Where a file of it is read. */
export const brandFile = (brand: Pick<Brand, 'id'>, file: string): string => (file.startsWith('/') ? file : `/api/library/brands/${brand.id}/files/${file}`);
export const markUrl = (brand: Brand): string | undefined => (brand.mark ? brandFile(brand, brand.mark.file) : undefined);

let brands: Brands | null = null;
const listeners = new Set<() => void>();
const tell = (next: Brands) => { brands = next; for (const fn of listeners) fn(); };
/* another tab changed them: a moment is written, and each reads the list again */
const changed = kept<string>('openfilm.library.brands-at', (raw) => raw ?? '', (at) => at);
const told = () => changed.set(String(Date.now()));

/** What the server said was wrong: its word for it (`not-an-address`, `cannot-read`), else its number. */
export class BrandError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
async function ask<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const response = await fetch(`/api/library/brands${path}`, { cache: 'no-store', ...(init ? { method: init.method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body ?? {}) } : {}) });
  const said = await response.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!response.ok) throw new BrandError(response.status, said.code ?? '', said.error ?? '');
  return said;
}

let reading: Promise<void> | null = null;
/** Read again; what is known stays when it cannot be. */
export const readBrands = (): Promise<void> => (reading ??= ask<{ brands: Brand[]; worn: string | null }>('').then(({ brands: list, worn }) => {
  if (!brands || JSON.stringify([brands.list, brands.worn]) !== JSON.stringify([list, worn])) tell({ list, worn });
}, () => { if (!brands) tell({ list: [], worn: null }); }).finally(() => { reading = null; }));

let watching = 0;
let stop = () => {};
function watch(): () => void {
  if (!watching) {
    const again = () => void readBrands();
    window.addEventListener('focus', again);
    const off = changed.subscribe(again);
    stop = () => { window.removeEventListener('focus', again); off(); };
  }
  watching += 1;
  return () => { watching -= 1; if (!watching) stop(); };
}
export const brandsNow = (): Brands => brands ?? { list: [], worn: null };
/** All of them, the first made first; null: not read yet. */
export function useBrands(): Brands | null {
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => brands, () => null);
  React.useEffect(() => { void readBrands(); return watch(); }, []);
  return now;
}

const settle = (brand: Brand): Brand => {
  const now = brandsNow();
  tell({ ...now, list: now.list.some((one) => one.id === brand.id) ? now.list.map((one) => (one.id === brand.id ? brand : one)) : [...now.list, brand] });
  told();
  return brand;
};
const one = (made: Promise<{ brand: Brand }>) => made.then(({ brand }) => settle(brand));

/** null takes a thing out; `seen`: how its logo looks, of the one that was looked at. */
export interface BrandChange {
  name?: string; line?: string; inks?: readonly Ink[]; title?: Letters | null; text?: Letters | null; ways?: Partial<Record<BrandPart, string>>;
  voice?: RoleVoice | null; music?: BrandMusic | null; mark?: Mark | null; films?: { opening?: string | null; ending?: string | null }; seen?: Mark;
}
/** What brings back what a change takes away. */
export function wasOf(brand: Brand, change: BrandChange): BrandChange {
  const was: BrandChange = {};
  if (change.name !== undefined) was.name = brand.name;
  if (change.line !== undefined) was.line = brand.line ?? '';
  if (change.inks !== undefined) was.inks = brand.inks;
  if (change.title !== undefined) was.title = brand.title ?? null;
  if (change.text !== undefined) was.text = brand.text ?? null;
  if (change.voice !== undefined) was.voice = brand.voice ?? null;
  if (change.music !== undefined) was.music = brand.music ?? null;
  if (change.mark !== undefined) was.mark = brand.mark ?? null;
  if (change.ways) was.ways = Object.fromEntries((Object.keys(change.ways) as BrandPart[]).map((part) => [part, wayOf(brand, part)]));
  if (change.films) was.films = Object.fromEntries((Object.keys(change.films) as ('opening' | 'ending')[]).map((part) => [part, brand.films?.[part] ?? null]));
  return was;
}

const markSeen = (file: string, { inks: _, ...seen }: Seen): Mark => ({ file, ...seen });
interface Found { said: string[]; often: string[]; ground?: string; words?: string }
/**
 * Its logo looked at, and what is seen of it kept. `found`: what its web site has, put together with the logo's colors;
 * without that its colors come from the logo when it has none yet.
 */
async function look(brand: Brand, found?: Found): Promise<Brand> {
  const url = markUrl(brand);
  const seen = url ? await lookAtMark(url) : null;
  const inks = seen && (found || !brand.inks.length) ? gatherInks({ mark: seen.inks, ...found }).map((hex) => ({ hex })) : null;
  if (!seen && !inks) return brand;
  return one(ask(`/${brand.id}`, { method: 'PATCH', body: { ...(seen ? { seen: markSeen(brand.mark!.file, seen) } : {}), ...(inks ? { inks } : {}) } }));
}

/** `item`: its logo in the Community's library. */
export type NewBrand = { site: string } | { name: string; path?: string; item?: string; line?: string; inks?: readonly Ink[]; title?: Letters; text?: Letters; of?: string };
/** Put in a film: the files that were not there. */
export interface BrandPut { files: Record<string, string>; fresh: string[] }

export const brandActions = {
  /** Of a web address, a logo or a name; the first of all is worn by new films. */
  async keep(from: NewBrand): Promise<Brand> {
    const { brand, found } = await ask<{ brand: Brand; found?: Found }>('', { method: 'POST', body: from });
    /* seen as it is meant to be seen from the first moment on */
    const ready = await look(brand, found).catch(() => brand);
    settle(ready);
    await readBrands();
    return ready;
  },
  change: (id: string, change: BrandChange): Promise<Brand> => one(ask(`/${id}`, { method: 'PATCH', body: change })),
  /** Its logo where what is shared is read from (`saved/…`); `picture`: one drawn of it, where its own is a drawing or there is none. */
  toShare: (id: string, picture?: string) => ask<{ path: string }>(`/${id}/share`, { method: 'POST', body: picture ? { picture } : {} }).then(({ path }) => path),
  /** Another logo, or an opening or ending of the person's own, from a file of this computer. */
  async file(id: string, of: 'mark' | 'opening' | 'ending', path: string): Promise<Brand> {
    const { brand } = await ask<{ brand: Brand }>(`/${id}/file`, { method: 'POST', body: { of, path } });
    return of === 'mark' ? settle(await look(brand).catch(() => brand)) : settle(brand);
  },
  /** The colors of its logo, the most of it first. */
  async fromMark(brand: Brand): Promise<string[]> {
    const url = markUrl(brand);
    const seen = url ? await lookAtMark(url) : null;
    return seen ? gatherInks({ mark: seen.inks }) : [];
  },
  async wear(id: string | null): Promise<void> { const { worn } = await ask<{ worn: string | null }>('/worn', { method: 'POST', body: { id } }); tell({ ...brandsNow(), worn }); told(); },
  async drop(id: string): Promise<void> { await ask(`/${id}`, { method: 'DELETE' }); const now = brandsNow(); tell({ list: now.list.filter((brand) => brand.id !== id), worn: now.worn === id ? null : now.worn }); told(); },
  async back(id: string): Promise<void> { await ask(`/${id}/back`, { method: 'POST' }); await readBrands(); told(); },
  into: (id: string, project: string, says: { person: string; role: string }, parts?: readonly string[]) => ask<BrandPut>(`/${id}/into`, { method: 'POST', body: { project, says, ...(parts ? { parts } : {}) } }),
  /** What was put in taken out again. */
  async outOf(project: string, fresh: readonly string[]): Promise<void> { for (const path of fresh) await api.removeFile(project, path); },
};

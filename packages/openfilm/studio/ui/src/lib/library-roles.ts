/**
 * The people, things and places that come back (角色): each with a name, how it looks, its pictures and, of a person,
 * the voice it speaks with (studio/server/roles.mjs; the canvas plugin's subjects are the same ones). The list is read
 * once for all who show it, and again as the window comes back or another tab changed it: an agent, or the canvas, may
 * have.
 */
import * as React from 'react';
import { api } from '@/api';
import { kept } from './sidebar-state';

export type RoleKind = 'person' | 'object' | 'place';
type RoleSubtype = 'product' | 'style' | 'other' | 'avatar';
export type SubjectType = RoleKind | RoleSubtype;
export const SUBJECT_TYPES: readonly SubjectType[] = ['person', 'avatar', 'place', 'object', 'product', 'style', 'other'];
export function subjectFields(type: SubjectType): { kind: RoleKind; subtype: RoleSubtype | null } {
  if (type === 'person' || type === 'place' || type === 'object') return { kind: type, subtype: null };
  return { kind: type === 'avatar' ? 'person' : 'object', subtype: type };
}
export const subjectType = (role: Role): SubjectType => role.subtype ?? role.kind;
export const ROLE_KINDS: readonly RoleKind[] = ['person', 'object', 'place'];
export interface RolePicture {
  role: 'face' | 'body' | 'expressions' | 'turnaround' | 'other'; file: string; url: string;
  /** what it shows (src/role-parts.mjs `VIEWS`), the look it is of, and what that face or pose is called */
  view?: string; look?: string; name?: string;
  /** what it is of, out of its ground; `half`: only down to the picture's foot; `plain`: shown as the photo it is */
  cut?: string; cutUrl?: string; half?: boolean; plain?: boolean;
  /** its width by its height; 0: not known */
  ratio?: number;
}
export interface RoleLook { id: string; name: string }
/** A voice of the library (`voice:<service>/<id>`) or one's own (`my:<uid>`). */
export interface RoleVoice { key: string; name: string }
export interface Role {
  id: string; name: string; kind: RoleKind; subtype?: RoleSubtype; about?: string;
  /** its pictures are photos of someone, who agreed to it */
  real?: boolean;
  /** its pictures were drawn for it */
  drawn?: boolean;
  voice?: RoleVoice; created: number; pictures: RolePicture[];
  /** what to mind of it */
  note?: string;
  /** another coat, another hour, another colour: each with its own pictures */
  looks?: RoleLook[];
  /** the colors it is made of, and what else is known of it (role-parts `FACTS`) */
  inks?: string[]; facts?: Record<string, string>;
  /** the ready-made one it was added from, by that one's id */
  of?: string;
  /** a ready-made one, not one's own yet: whose it is, the sort it is among, and where its pictures are fetched from */
  ready?: ReadyMade;
}
/** `by`: whose it is; `items`: its pictures in the Community's library, in their order (without them it comes with the app). */
export interface ReadyMade { by: string; sort?: string | undefined; license?: string | undefined; pack?: string | undefined; items?: readonly string[] | undefined }
/** At most this many pictures of one, as the server has it, and this many brought in one go. */
export const PICTURES_MOST = 80;
export const AT_ONCE = 12;

let list: readonly Role[] | null = null;
const listeners = new Set<() => void>();
const tell = (next: readonly Role[]) => { list = next; for (const fn of listeners) fn(); };
/* another tab changed them: a moment is written, and each reads the list again */
const changed = kept<string>('openfilm.library.roles-at', (raw) => raw ?? '', (at) => at);
const told = () => changed.set(String(Date.now()));

/** One that did not change stays the same object: a tile of it is not drawn again. */
export function sameRoles(had: readonly Role[], next: readonly Role[]): readonly Role[] {
  const known = new Map(had.map((role) => [role.id, role]));
  const all = next.map((role) => { const before = known.get(role.id); return before && JSON.stringify(before) === JSON.stringify(role) ? before : role; });
  return all.length === had.length && all.every((role, i) => role === had[i]) ? had : all;
}

/** What the server said was wrong: its word for it (`no-service`, `balance`), else its number. */
export class RoleError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
async function ask<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const response = await fetch(`/api/library/roles${path}`, { cache: 'no-store', ...(init ? { method: init.method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body ?? {}) } : {}) });
  const said = await response.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!response.ok) throw new RoleError(response.status, said.code ?? '', said.error ?? '');
  return said;
}

let reading: Promise<void> | null = null;
/** Read again; what is known stays when it cannot be. */
export const readRoles = (): Promise<void> => (reading ??= ask<{ roles: Role[]; looking?: boolean }>('').then(({ roles, looking }) => { const next = sameRoles(list ?? [], roles); if (next !== list) tell(next); if (looking && watching) setTimeout(() => void readRoles(), 900); }, () => { if (!list) tell([]); }).finally(() => { reading = null; }));

let watching = 0;
let stop = () => {};
function watch(): () => void {
  if (!watching) {
    const again = () => void readRoles();
    window.addEventListener('focus', again);
    const off = changed.subscribe(again);
    stop = () => { window.removeEventListener('focus', again); off(); };
  }
  watching += 1;
  return () => { watching -= 1; if (!watching) stop(); };
}
/** As they were read last. */
export const rolesNow = (): readonly Role[] => list ?? [];
/** All of them, the latest first; null: not read yet. */
export function useRoles(): readonly Role[] | null {
  const now = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => list, () => null);
  React.useEffect(() => { void readRoles(); return watch(); }, []);
  return now;
}

const settle = (role: Role): Role => { const had = list ?? []; tell(had.some((one) => one.id === role.id) ? had.map((one) => (one.id === role.id ? role : one)) : [role, ...had]); told(); return role; };
const one = (made: Promise<{ role: Role }>) => made.then(({ role }) => settle(role));

export type NewRole = { name: string; kind: RoleKind; subtype?: RoleSubtype | null; about?: string; note?: string; facts?: Record<string, string>; real?: boolean; voice?: RoleVoice;
  looks?: readonly RoleLook[]; inks?: readonly string[]; /** the ready-made one it is added from */ of?: string; /** what each of its pictures shows */ says?: readonly PictureSays[] } & (
  /* its pictures: files of this computer, or one drawn for it */
  | { paths: readonly string[]; views?: readonly string[] }
  /* the app's own ready-made ones: sent whole, as `data:` addresses */
  | { images: readonly string[] }
  /* the Community's, by their library ids */
  | { items: readonly string[] }
  | { drawn: { id: string; at: number } }
);
/** `voice` null: none. `files`: its pictures, in this order; one left out is gone, and back when it is named again. */
export interface RoleChange { name?: string; kind?: RoleKind; subtype?: RoleSubtype | null; about?: string; real?: boolean; voice?: RoleVoice | null; files?: readonly string[];
  note?: string; looks?: readonly RoleLook[]; inks?: readonly string[]; facts?: Readonly<Record<string, string>>;
  /** as `files`, each with what is said of it */
  pictures?: readonly Omit<RolePicture, 'role' | 'url' | 'cutUrl'>[] }
/** What is said of pictures as they come. */
export interface PictureSays { view?: string | undefined; look?: string | undefined; name?: string | undefined }
export type Drawn = { url: string } | { failed: 'balance' | 'failed'; why: string } | null;
/** A film it is in; `old`: with pictures of it from before. */
export interface RoleFilm { id: string; name: string; old?: boolean }

export const roleActions = {
  keep: (role: NewRole) => one(ask('', { method: 'POST', body: role })),
  change: (id: string, change: RoleChange) => one(ask(`/${id}`, { method: 'PATCH', body: change })),
  add: (id: string, paths: readonly string[], says: PictureSays = {}) => one(ask(`/${id}/pictures`, { method: 'POST', body: { ...says, paths } })),
  /** One of those drawn for it (`try`) kept with it. */
  addDrawn: (id: string, drawn: { id: string; at: number }, says: PictureSays = {}) => one(ask(`/${id}/pictures`, { method: 'POST', body: { ...says, drawn } })),
  /** What that picture is of, out of its ground. */
  cut: (id: string, file: string) => one(ask(`/${id}/cut`, { method: 'POST', body: { file } })),
  async drop(id: string): Promise<void> { await ask(`/${id}`, { method: 'DELETE' }); tell((list ?? []).filter((role) => role.id !== id)); told(); },
  async back(id: string): Promise<void> { await ask(`/${id}/back`, { method: 'POST' }); await readRoles(); told(); },
  /** Its pictures in a film; answers those that were not there. */
  into: (id: string, project: string) => ask<{ fresh: string[] }>(`/${id}/into`, { method: 'POST', body: { project } }).then(({ fresh }) => { putsAre(puts + 1); return fresh; }),
  /** Those put in taken out again. */
  async outOf(project: string, fresh: readonly string[]): Promise<void> { for (const path of fresh) await api.removeFile(project, path); putsAre(puts + 1); },
  /** Four drawn of what the words say, or a few more views of one. */
  draw: (type: SubjectType, look: string) => ask<{ id: string }>('/draw', { method: 'POST', body: { ...subjectFields(type), look } }).then(({ id }) => id),
  /** `how` none: the views it lacks. */
  more: (id: string, how: { views?: readonly string[]; look?: string; words?: string; name?: string } = {}) => ask<{ id: string }>(`/${id}/draw`, { method: 'POST', body: how }).then((made) => made.id),
  /** One picture of what the words say, with it (in that look), or in this style. */
  tryIt: (id: string, words: string, look = '') => ask<{ id: string }>(`/${id}/try`, { method: 'POST', body: { words, ...(look ? { look } : {}) } }).then((made) => made.id),
  /** Copies of its pictures where what is shared is read from (`saved/…`), in their order. */
  toShare: (id: string) => ask<{ pictures: { file: string; path: string }[] }>(`/${id}/share`, { method: 'POST' }).then(({ pictures }) => pictures),
  /** A line of one's own said by its voice: where it is heard. */
  say: (id: string, words: string, access: { via: string; model?: string | undefined }) => ask<{ url: string }>(`/${id}/say`, { method: 'POST', body: { words, ...access } }).then((made) => made.url),
  drawn: (id: string) => ask<{ pictures: Drawn[]; left: number }>(`/draw/${id}`),
};

/* how often one was put into a film or taken out of it here: who shows the films it is in asks again */
let puts = 0;
const putListeners = new Set<() => void>();
const putsAre = (n: number) => { puts = n; for (const fn of putListeners) fn(); };
/** The films it is in; null: not known yet. */
export function useRoleFilms({ id, pictures }: Role): readonly RoleFilm[] | null {
  const now = React.useSyncExternalStore((fn) => { putListeners.add(fn); return () => { putListeners.delete(fn); }; }, () => puts, () => 0);
  const [films, setFilms] = React.useState<readonly RoleFilm[] | null>(null);
  React.useEffect(() => {
    let live = true;
    void ask<{ films: RoleFilm[] }>(`/${id}/films`).then((said) => { if (live) setFilms(said.films); }, () => {});
    return () => { live = false; };
  }, [id, pictures.length, now]);
  return films;
}

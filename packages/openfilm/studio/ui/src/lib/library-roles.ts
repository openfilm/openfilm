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
export const ROLE_KINDS: readonly RoleKind[] = ['person', 'object', 'place'];
export interface RolePicture { role: 'face' | 'body' | 'expressions' | 'turnaround' | 'other'; file: string; url: string }
/** A voice of the library (`voice:<service>/<id>`) or one's own (`my:<uid>`). */
export interface RoleVoice { key: string; name: string }
export interface Role {
  id: string; name: string; kind: RoleKind; about?: string;
  /** its pictures are photos of someone, who agreed to it */
  real?: boolean;
  /** its pictures were drawn for it */
  drawn?: boolean;
  voice?: RoleVoice; created: number; pictures: RolePicture[];
}
/** At most this many pictures of one, as the server has it. */
export const PICTURES_MOST = 12;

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
export const readRoles = (): Promise<void> => (reading ??= ask<{ roles: Role[] }>('').then(({ roles }) => { const next = sameRoles(list ?? [], roles); if (next !== list) tell(next); }, () => { if (!list) tell([]); }).finally(() => { reading = null; }));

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

export type NewRole = { name: string; kind: RoleKind; about?: string; real?: boolean; voice?: RoleVoice } & (
  /* its pictures: files of this computer, or one drawn for it */
  | { paths: readonly string[] }
  | { drawn: { id: string; at: number } }
);
/** `voice` null: none. `files`: its pictures, in this order; one left out is gone, and back when it is named again. */
export interface RoleChange { name?: string; kind?: RoleKind; about?: string; real?: boolean; voice?: RoleVoice | null; files?: readonly string[] }
export type Drawn = { url: string } | { failed: 'balance' | 'failed'; why: string } | null;
export interface RoleFilm { id: string; name: string }

export const roleActions = {
  keep: (role: NewRole) => one(ask('', { method: 'POST', body: role })),
  change: (id: string, change: RoleChange) => one(ask(`/${id}`, { method: 'PATCH', body: change })),
  add: (id: string, paths: readonly string[]) => one(ask(`/${id}/pictures`, { method: 'POST', body: { paths } })),
  async drop(id: string): Promise<void> { await ask(`/${id}`, { method: 'DELETE' }); tell((list ?? []).filter((role) => role.id !== id)); told(); },
  async back(id: string): Promise<void> { await ask(`/${id}/back`, { method: 'POST' }); await readRoles(); told(); },
  /** Its pictures in a film; answers those that were not there. */
  into: (id: string, project: string) => ask<{ fresh: string[] }>(`/${id}/into`, { method: 'POST', body: { project } }).then(({ fresh }) => { putsAre(puts + 1); return fresh; }),
  /** Those put in taken out again. */
  async outOf(project: string, fresh: readonly string[]): Promise<void> { for (const path of fresh) await api.removeFile(project, path); putsAre(puts + 1); },
  /** Four drawn of what the words say, or a few more views of one. */
  draw: (kind: RoleKind, look: string) => ask<{ id: string }>('/draw', { method: 'POST', body: { kind, look } }).then(({ id }) => id),
  more: (id: string) => ask<{ id: string }>(`/${id}/draw`, { method: 'POST' }).then((made) => made.id),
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

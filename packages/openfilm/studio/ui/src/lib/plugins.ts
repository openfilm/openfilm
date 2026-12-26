/**
 * OpenFilm's plugins as Studio shows them (src/plugins.mjs; the library's Plugins tab): which are on, kept by Studio in
 * the shared prefs so the desktop app, Studio in a browser and the agents' CLI agree. Read once and again when the window comes back (another
 * window may have changed them); a change here is told to every part of the page at once.
 *
 * The workbenches on are needed before the first paint (the top bar's switch, the ways of working a project offers),
 * so the last answer is kept in this browser and used until Studio answers. A choice made before plugins were kept by
 * Studio (the ways of working, kept in this browser) is carried over once.
 */
import React, { useSyncExternalStore } from 'react';
import type { BlockDecl } from '../../../../src/plugin-blocks.mjs';
import { studioHost } from './host.ts';

/** A workbench's name: its plugin's (`edit`, `canvas`), or the uid of one someone made, for the surface it brings (components/surfaces). */
export type Workbench = string;
/** A tab of the library drawer a plugin brings (openfilm/src/plugins.mjs tabOf): its name and mark, the plugin's own where left out. */
export interface PluginTab { title?: Record<string, string>; icon?: string }

/**
 * A plugin: its words by language (`title`, `summary`), its mark's name, the workbench, the blocks it is laid out in
 * (lib/blocks), the library's tab, the skills and the commands it brings, whether it is on, and whether it is still
 * being made good (`beta`) or not made yet (`soon`: no switch). One someone made is a skill with a surface
 * (lib/project-plugins): `appIcon` its app icon's address (components/AppIcon; OpenFilm's own too), `skill` its uid, by which it is turned, `page` its surface's address, and `files` where the
 * project's files are for that page.
 */
/** What a person could say to use a plugin, and what the agent then does (src/plugins.mjs exampleOf). */
export type PluginExample = string | { say: string; does?: string };
/** A plugin's page's highlights, keys, video and pictures (src/plugins.mjs showcaseOf). */
export interface PluginShowcase {
  highlights?: Record<string, { icon: string; title: string; text: string }[]>;
  /** a keymap action's id, or keys of its own with what they do by language */
  keys?: (string | { keys: string[]; label: Record<string, string> })[];
  /** a short recording of it at work and its poster, files in its folder (served at /api/plugin-preview/<id>/<file>) */
  video?: { src: string; poster?: string };
  /** pictures of it at work (its interface), files in its folder served the same way: the store shows the first large */
  pictures?: string[];
}

/** Where one of a plugin's own files its showcase names is served (a picture of it at work, its recording, the poster). */
export const pluginFileUrl = (id: string, file: string): string => `/api/plugin-preview/${encodeURIComponent(id)}/${file.split('/').map(encodeURIComponent).join('/')}`;

export interface Plugin {
  id: string; title?: Record<string, string>; summary?: Record<string, string>; details?: Record<string, string>; examples?: Record<string, PluginExample[]>; profile?: Profile; icon?: string; appIcon?: string;
  /** what it needs beyond OpenFilm, by language (a company's own command line, an app) */
  needs?: Record<string, string>;
  /** its page's highlights by language and the keys it is used with (src/plugins.mjs showcaseOf) */
  showcase?: PluginShowcase;
  workbench?: Workbench; blocks?: string | readonly (BlockDecl | string)[]; tab?: PluginTab;
  /**
   * where the page has its workbench, as its manifest says (src/plugins.mjs placingOf; lib/work-modes): `start`, a project
   * opens on it, and its element is put in the page with it; `view`, the workbench it is a view of, drawn by that one's
   * element; `kept`, its element kept in a box of its own over the panes; `web`, Studio in a browser offers it too;
   * `fixedLayout`, no layout presets or editing; `history`, the top bar has the project's Version history while it is shown
   */
  start?: boolean; view?: string; kept?: boolean; web?: boolean; fixedLayout?: boolean; history?: boolean;
  /** the home offers a project started on its workbench, beside starting with words (its manifest's `home`); it opens in Studio */
  home?: boolean;
  /** its workbench is what Chat shows of a project (lib/app-mode), whether Studio offers it among its editors or not (`on`) */
  chat?: boolean;
  /** the ids it had before (its manifest's `formerly`), the uid of one from the Community whose place it took too: one kept somewhere (the person's order, the tabs, a film's parts) is read as its own */
  formerly?: readonly string[];
  /** The workbenches it adds to (its manifest's `extends`): its module is loaded while it is on and one of them is in the page. */
  extends?: readonly string[];
  /** the files of a project its workbench shows, as patterns (its manifest's `opens`): a link to one opens it */
  opens?: readonly string[];
  skills: string[]; commands?: string[]; on: boolean; beta?: boolean; soon?: boolean; skill?: string; page?: string; files?: string; runs?: boolean; inApp?: boolean; element?: string;
  /** a connector's MCP servers (src/plugins.mjs readMcpServers): given to the agent while it is on */
  mcpServers?: Record<string, { type: 'http'; url: string } | { type: 'stdio'; command: string }>;
  /** the company's own command line that a connector with no server works through, by its name; its skill teaches it */
  commandLine?: string;
  /** a connector's id at the app's door when it is not the plugin's own (one from the Community or the person's: openfilm/src/connector-list.mjs connectorId) */
  connector?: string;
  /** got (one OpenFilm comes with always is); not got, it is only in the Community's store */
  installed?: boolean;
  /**
   * a library: what other plugins build on (the film: its format, player and engine), with no switch and no place in
   * the person's lists, on while a plugin on requires it (src/plugins.mjs `library`); a plugin's page says it builds on it
   */
  library?: boolean;
  /** what it builds on: skills, and the libraries among them, by name (src/plugins.mjs `requires`) */
  requires?: string[];
  /** comes with OpenFilm: turned off, never removed */
  builtIn?: boolean;
  /** its keyboard shortcuts: tabs of Settings › Keyboard shortcuts, actions and keys that are always the same (lib/keymap) */
  shortcuts?: import('./keymap.ts').DeclaredKeys;
}

/**
 * One that lets the agent work with a service: through the service's own server, which the app connects to
 * (`mcpServers`), or through the company's own command line on this computer, which leaves the app nothing to connect
 * (`commandLine`). A person looks for both in one place, so every list has them together.
 */
export const isConnector = (p: Pick<Plugin, 'mcpServers' | 'commandLine'>): boolean => Boolean(p.mcpServers || p.commandLine);

/** How a plugin or a skill is listed and rated for people (src/plugins.mjs profileOf). */
export interface Profile {
  category?: 'material' | 'edit' | 'picture' | 'sound' | 'recipe' | 'tool';
  difficulty?: number; ease?: number; audience?: Record<string, string>; cost?: 'free' | 'generation';
}

/** The desktop offers every editor. The browser edition has only the shipped editors marked for the web. */
export const workbenchHere = (p: Pick<Plugin, 'web' | 'skill'>, inApp: boolean = Boolean(studioHost)): boolean =>
  inApp || Boolean(p.web && !p.skill);

/** Filter before building the launcher, opening links or preloading editors. Keep connectors and extensions. */
export const pluginHere = (p: Plugin): boolean => !p.workbench || workbenchHere(p);

/* none known until Studio answers (what a browser kept of an earlier answer is used meanwhile): the page names no
   plugin of its own (shell/workbenches waits for the answer before it says none is on) */
const DEFAULT: readonly Plugin[] = [];
const KEPT = 'openfilm.plugins';
/** The ways of working as they were kept in this browser before (`edit,canvas`). */
const BEFORE = 'openfilm.workModes';

const listeners = new Set<() => void>();
let current: readonly Plugin[] | null = null;
/** The order the person put the workbenches in (plugin ids, uids of those someone made), kept in this browser too. */
const KEPT_ORDER = 'openfilm.workbenchOrder';
let order: readonly string[] | null = null;
const KEPT_START = 'openfilm.workbenchStart';
let preferredStart: string | null | undefined;
let asked = false;
/** Studio has answered since this page opened: what is kept in this browser may be of another launch (addresses change). */
let answered = false;

const valid = (list: unknown): list is Plugin[] => Array.isArray(list) && list.length > 0
  && list.every((p) => p && typeof p === 'object' && typeof (p as Plugin).id === 'string' && typeof (p as Plugin).on === 'boolean');

function kept(): readonly Plugin[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEPT) ?? 'null');
    if (valid(raw)) return raw;
  } catch { /* none kept, or no localStorage */ }
  return DEFAULT;
}

function take(next: readonly Plugin[], nextOrder?: unknown, nextStart?: unknown): void {
  current = next;
  try { localStorage.setItem(KEPT, JSON.stringify(next)); } catch { /* this session only */ }
  if (Array.isArray(nextOrder)) {
    order = nextOrder.filter((id): id is string => typeof id === 'string');
    try { localStorage.setItem(KEPT_ORDER, JSON.stringify(order)); } catch { /* this session only */ }
  }
  if (typeof nextStart === 'string' || nextStart === null) {
    preferredStart = nextStart;
    try {
      if (nextStart === null) localStorage.removeItem(KEPT_START);
      else localStorage.setItem(KEPT_START, nextStart);
    } catch { /* this session only */ }
  }
  for (const fn of listeners) fn();
}

const put = (id: string, on: boolean | null) => fetch(`/api/plugins/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) });

async function read(): Promise<void> {
  const body = await fetch('/api/plugins', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null), () => null) as { plugins?: unknown; order?: unknown; start?: unknown } | null;
  if (!valid(body?.plugins)) return;
  let plugins = body.plugins;
  /* the choice this browser kept before: told to Studio once */
  let before: string | null = null;
  try { before = localStorage.getItem(BEFORE); } catch { /* none */ }
  if (before != null) {
    const on = new Set(before.split(','));
    const differ = plugins.filter((p) => !p.soon && !p.chat && p.workbench && workbenchHere(p) && on.has(p.workbench) !== p.on).sort((a, b) => Number(on.has(b.workbench!)) - Number(on.has(a.workbench!)));
    for (const p of on.size ? differ : []) {
      // eslint-disable-next-line no-await-in-loop
      const answer = await put(p.id, on.has(p.workbench!)).then((r) => (r.ok ? r.json() : null), () => null) as { plugins?: unknown } | null;
      if (valid(answer?.plugins)) plugins = answer.plugins;
    }
    try { localStorage.removeItem(BEFORE); } catch { /* none */ }
  }
  answered = true;
  take(plugins, body.order, body.start);
}

function start(): void {
  if (asked || typeof window === 'undefined') return;
  asked = true;
  void read();
  window.addEventListener('focus', () => { void read(); });
  window.addEventListener('storage', (event) => {
    if (event.key === KEPT_ORDER) order = null;
    else if (event.key === KEPT_START) preferredStart = event.newValue;
    else return;
    for (const fn of listeners) fn();
  });
}

/** Be told each time the plugins change (one turned on or off, Studio's answer); returns the way to stop. */
export function onPlugins(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Read them again: something else changed them (a skill turned on turns its plugin on). */
export const refreshPlugins = (): void => { void read(); };

/** The plugins, each with whether it is on. */
export function readPlugins(): readonly Plugin[] {
  current ??= kept();
  start();
  return current;
}

/** Turn a plugin on or off. Rejects with what Studio said (one not made yet has no switch). */
export async function setPluginOn(id: string, on: boolean): Promise<void> {
  /* shown at once, as a switch flips; what Studio answers is what stays */
  const was = readPlugins();
  take(was.map((p) => (p.id === id ? { ...p, on, installed: true } : p)));
  const res = await put(id, on).catch(() => null);
  const body = await res?.json().catch(() => ({})) as { plugins?: unknown; order?: unknown; error?: string } | undefined;
  if (!res?.ok || !valid(body?.plugins)) { take(was); throw new Error(body?.error ?? 'failed'); }
  take(body.plugins, body.order);
}

/**
 * Whether a plugin is the person's: had or not, and no third way between. One of OpenFilm's own is while it is on (one
 * taken out, those it comes with too, is in the store again, there at once when it is installed); one someone made,
 * while its skill is here.
 */
export const isInstalled = (p: Plugin): boolean => (p.skill ? p.installed ?? p.on : p.on);

/** Remove a plugin the person got (one OpenFilm comes with is only turned off). Rejects with what Studio said. */
export async function removePlugin(id: string): Promise<void> {
  const was = readPlugins();
  take(was.map((p) => (p.id === id ? { ...p, on: false, installed: false } : p)));
  const res = await put(id, null).catch(() => null);
  const body = await res?.json().catch(() => ({})) as { plugins?: unknown; order?: unknown; error?: string } | undefined;
  if (!res?.ok || !valid(body?.plugins)) { take(was); throw new Error(body?.error ?? 'failed'); }
  take(body.plugins, body.order);
}

/** The order the person put the workbenches in: ids first to last (what it leaves out keeps its place after them). */
export function readWorkbenchOrder(): readonly string[] {
  if (order == null) {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(KEPT_ORDER) ?? '[]');
      const now = new Map(readPlugins().flatMap((p) => (p.formerly ?? []).map((was) => [was, p.id] as const)));
      order = Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === 'string').map((id) => now.get(id) ?? id))] : [];
    } catch { order = []; }
  }
  start();
  return order;
}

/** Put the workbenches in an order (shown at once; Studio keeps it for every OpenFilm on this computer). */
export async function setWorkbenchOrder(ids: readonly string[]): Promise<boolean> {
  const was = readWorkbenchOrder();
  take(readPlugins(), ids);
  const res = await fetch('/api/plugin-order', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: ids }) }).catch(() => null);
  const body = await res?.json().catch(() => ({})) as { order?: unknown } | undefined;
  if (!res?.ok || !Array.isArray(body?.order)) { take(readPlugins(), was); return false; }
  take(readPlugins(), body.order);
  return true;
}

/** The workbench a kept name stands for now: one whose plugin had that id before (`formerly`) is that plugin's. */
export const workbenchNow = (name: string): string => readPlugins().find((p) => p.workbench && p.formerly?.includes(name))?.workbench ?? name;

export function useWorkbenchOrder(): readonly string[] {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, readWorkbenchOrder, () => EMPTY);
}
const EMPTY: readonly string[] = [];

function readWorkbenchStart(): string | null {
  if (preferredStart === undefined) {
    try { preferredStart = localStorage.getItem(KEPT_START); } catch { preferredStart = null; }
  }
  start();
  return preferredStart;
}

export function useWorkbenchStart(): string | null {
  return useSyncExternalStore(onPlugins, readWorkbenchStart, () => null);
}

export async function setWorkbenchStart(name: string | null): Promise<boolean> {
  const res = await fetch('/api/plugin-start', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ start: name }) }).catch(() => null);
  const body = await res?.json().catch(() => ({})) as { start?: unknown } | undefined;
  if (!res?.ok || (typeof body?.start !== 'string' && body?.start !== null)) return false;
  take(readPlugins(), undefined, body.start);
  return true;
}

/** A list in the person's order: those they placed first, as placed, then the rest as they were (openfilm/src/plugins.mjs inPersonsOrder). */
export function inPersonsOrder<T extends { id: string }>(list: readonly T[], ids: readonly string[]): T[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  return list.map((item, i) => ({ item, i, o: at.get(item.id) ?? ids.length + i })).sort((a, b) => a.o - b.o || a.i - b.i).map((x) => x.item);
}

/** The plugins as Studio said them since this page opened; null until it has (what is kept in this browser is of an earlier launch). */
export function useStudioPlugins(): readonly Plugin[] | null {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => (start(), answered ? current : null), () => null);
}

/* Keep each snapshot stable across reads. An embedded host can become available as Studio starts. */
let listedOf: { from: readonly Plugin[]; inApp: boolean; list: readonly Plugin[] } | null = null;
const listed = (all: readonly Plugin[]): readonly Plugin[] => {
  const inApp = Boolean(studioHost);
  if (listedOf?.from !== all || listedOf.inApp !== inApp) {
    listedOf = { from: all, inApp, list: all.filter((p) => !p.library && pluginHere(p)) };
  }
  return listedOf.list;
};

/** The plugins the person turns and sees (no library: those are what the others build on, src/plugins.mjs `library`). */
export function usePlugins(): readonly Plugin[] {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => listed(readPlugins()), () => DEFAULT);
}

/* the same object until the plugins change (a store is read by its value) */
let chatOf: { from: readonly Plugin[]; plugin: Plugin | null } | null = null;
const chatWorkbench = (): Plugin | null => {
  const from = readPlugins();
  if (chatOf?.from !== from) {
    const own = from.find((p) => p.chat && p.workbench);
    const there = own?.requires?.every((id) => from.every((p) => p.id !== id || !p.library || p.on)) ?? true;
    chatOf = { from, plugin: own && there ? (own.on ? own : { ...own, on: true }) : null };
  }
  return chatOf.plugin;
};

/**
 * The plugin whose workbench Chat shows of a project (lib/app-mode), on whatever its switch says: that is whether Studio
 * offers it too. Null while what it builds on is off: there is no Chat then.
 */
export function useChatWorkbench(): Plugin | null {
  return useSyncExternalStore(onPlugins, chatWorkbench, () => null);
}

const pluginsKnown = (): boolean => readPlugins().length > 0;
/** Whether the plugins are known at all: as Studio said them, or as this browser kept them of an earlier launch. */
export const usePluginsKnown = (): boolean => useSyncExternalStore(onPlugins, pluginsKnown, () => false);

/** The libraries, which plugins build on and a plugin's page names. */
export function useLibraries(): readonly Plugin[] {
  const all = useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, readPlugins, () => DEFAULT);
  return React.useMemo(() => all.filter((p) => p.library), [all]);
}

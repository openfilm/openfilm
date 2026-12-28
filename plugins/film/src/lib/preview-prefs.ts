/**
 * The preview's switches, kept on this machine across projects:
 *   · `fitPages` (on by default): pages draw their canvas and 3D at the size the viewer shows them (their
 *     devicePixelRatio is the viewer's, see plugins/film/src/player/Preview), not at the film's full size scaled down: the same picture
 *     in the viewer, for a fraction of the drawing. Exports always draw at full size.
 *   · `renders` (on by default): a stretch that plays late is rendered in the background once the film stops, and
 *     played from that render from then on (plugins/film/server/preview-cache.mjs, editor/use-preview-renders).
 *   · `stats` (off by default, Settings → Developer): the viewer's corner says how playing goes.
 *   · `safeArea` (off by default): action-safe and title-safe guides over the picture, never in the film or an export.
 */
import { useSyncExternalStore } from 'react';

export type EffectPreviewMode = 'auto' | 'smooth' | 'quality';
export type SafeAreaMode = 'off' | 'both' | 'action' | 'title';
export type PreviewPrefs = { fitPages: boolean; renders: boolean; stats: boolean; effects: EffectPreviewMode; safeArea: SafeAreaMode };
type Pref = Exclude<keyof PreviewPrefs, 'effects' | 'safeArea'>;

const DEFAULTS: PreviewPrefs = { fitPages: true, renders: true, stats: false, effects: 'auto', safeArea: 'off' };
const KEY: Record<Pref, string> = { fitPages: 'openfilm.preview.fitPages', renders: 'openfilm.preview.renders', stats: 'openfilm.preview.stats' };

/** Without localStorage (private window), the choices last this session. */
const memory: Partial<PreviewPrefs> = {};
const listeners = new Set<() => void>();
let current: PreviewPrefs | null = null;

function read(pref: Pref): boolean {
  try {
    const raw = localStorage.getItem(KEY[pref]);
    if (raw != null) return raw !== '0';
  } catch { /* no localStorage: this session's choice */ }
  return memory[pref] ?? DEFAULTS[pref];
}

function readEffectMode(): EffectPreviewMode {
  try { const value = localStorage.getItem('openfilm.preview.effects'); if (value === 'auto' || value === 'smooth' || value === 'quality') return value; } catch {}
  return memory.effects ?? 'auto';
}

function readSafeAreaMode(): SafeAreaMode {
  try {
    const value = localStorage.getItem('openfilm.preview.safeArea');
    if (value === 'off' || value === 'both' || value === 'action' || value === 'title') return value;
  } catch {}
  return memory.safeArea ?? 'off';
}

export function writeEffectPreviewMode(mode: EffectPreviewMode): void {
  memory.effects = mode;
  try { localStorage.setItem('openfilm.preview.effects', mode); } catch {}
  current = { ...readPreviewPrefs(), effects: mode };
  for (const fn of listeners) fn();
}

export function writeSafeAreaMode(mode: SafeAreaMode): void {
  memory.safeArea = mode;
  try { localStorage.setItem('openfilm.preview.safeArea', mode); } catch {}
  current = { ...readPreviewPrefs(), safeArea: mode };
  for (const fn of listeners) fn();
}

export function readPreviewPrefs(): PreviewPrefs {
  current ??= { fitPages: read('fitPages'), renders: read('renders'), stats: read('stats'), effects: readEffectMode(), safeArea: readSafeAreaMode() };
  return current;
}

export function writePreviewPref(pref: Pref, on: boolean): void {
  memory[pref] = on;
  try { localStorage.setItem(KEY[pref], on ? '1' : '0'); } catch { /* not stored: `memory` has it */ }
  current = { ...readPreviewPrefs(), [pref]: on };
  for (const fn of listeners) fn();
}

/** The switches, kept up to date wherever one is changed. */
export function usePreviewPrefs(): PreviewPrefs {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, readPreviewPrefs, () => DEFAULTS);
}

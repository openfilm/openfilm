/**
 * A person's own color presets, kept by Studio on this computer (`/api/color-presets`): the same list in every
 * inspector and tab, read once and again when the window comes to the front (another one may have changed it).
 */
import React from 'react';
import { api, type ColorPreset, type ColorPresetInput } from '@/api';

export type { ColorPreset, ColorPresetInput };

export interface ColorPresetsStore {
  presets: readonly ColorPreset[];
  save: (input: ColorPresetInput) => Promise<ColorPreset>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

let presets: readonly ColorPreset[] = [];
let reading: Promise<void> | null = null;
let read = false;
const heard = new Set<() => void>();
const publish = (next: ColorPreset[]) => { presets = next; read = true; for (const fn of heard) fn(); };
const load = () => { reading ??= api.colorPresets().then(publish, () => {}).finally(() => { reading = null; }); };

const subscribe = (fn: () => void) => {
  if (!heard.size) window.addEventListener('focus', load);
  heard.add(fn);
  if (!read) load();
  return () => {
    heard.delete(fn);
    if (!heard.size) window.removeEventListener('focus', load);
  };
};
const actions = {
  save: async (input: ColorPresetInput) => { const saved = await api.saveColorPreset(input); publish(saved.presets); return saved.preset; },
  rename: async (id: string, name: string) => { publish((await api.renameColorPreset(id, name)).presets); },
  remove: async (id: string) => { publish((await api.deleteColorPreset(id)).presets); },
};

export function useColorPresets(): ColorPresetsStore {
  const now = React.useSyncExternalStore(subscribe, () => presets);
  return React.useMemo(() => ({ presets: now, ...actions }), [now]);
}

/** A file a preset wears, by its name in the store: read once (one never changes). */
const texts = new Map<string, Promise<string>>();
export function colorPresetFile(file: string): Promise<string> {
  let text = texts.get(file);
  if (!text) {
    text = api.colorPresetFile(file);
    texts.set(file, text);
    text.catch(() => texts.delete(file));
  }
  return text;
}

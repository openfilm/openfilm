/**
 * Custom face retouching presets persisted in Studio's home (`beauty-presets.json`) via `/api/beauty-presets`,
 * kept in sync across mounted inspectors and browser tabs.
 */
import React from 'react';
import { api, type BeautyPreset } from '@/api';

export type { BeautyPreset };

const EVENT = 'openfilm.beautyPresets';
let cache: BeautyPreset[] = [];
let loaded = false;
let loading: Promise<BeautyPreset[]> | null = null;

function publish(next: BeautyPreset[]) {
  cache = next;
  loaded = true;
  window.dispatchEvent(new Event(EVENT));
}

function loadOnce(): Promise<BeautyPreset[]> {
  if (loading) return loading;
  loading = api.beautyPresets().then(
    (presets) => {
      publish(presets);
      return presets;
    },
    () => cache,
  ).finally(() => {
    loading = null;
  });
  return loading;
}

export interface BeautyPresetsStore {
  presets: readonly BeautyPreset[];
  save: (input: { name: string; vars: Record<string, string>; thumbnail: string | null }) => Promise<BeautyPreset>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export function useBeautyPresets(): BeautyPresetsStore {
  const [presets, setPresets] = React.useState<BeautyPreset[]>(cache);
  React.useEffect(() => {
    const sync = () => setPresets(cache);
    window.addEventListener(EVENT, sync);
    const onFocus = () => { void loadOnce(); };
    window.addEventListener('focus', onFocus);
    if (!loaded) void loadOnce();
    else sync();
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const save = React.useCallback(async (input: { name: string; vars: Record<string, string>; thumbnail: string | null }) => {
    const { preset, presets: next } = await api.saveBeautyPreset(input);
    publish(next);
    return preset;
  }, []);

  const rename = React.useCallback(async (id: string, name: string) => {
    const { presets: next } = await api.renameBeautyPreset(id, name);
    publish(next);
  }, []);

  const remove = React.useCallback(async (id: string) => {
    const { presets: next } = await api.deleteBeautyPreset(id);
    publish(next);
  }, []);

  return { presets, save, rename, remove };
}

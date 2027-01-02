/**
 * Personal color look presets persisted in Studio's home (`look-presets.json`) via `/api/look-presets`,
 * kept in sync across mounted inspectors and tabs via a shared module cache and window events.
 */
import * as React from 'react';

export interface LookPreset {
  id: string;
  name: string;
  names?: Record<string, string>;
  category: string;
  tags: string[];
  favorite: boolean;
  license: string;
  defaultAmount: number;
  inputSpace: string;
  kind: string;
  includes?: Record<string, boolean>;
  adjustKeys?: string[];
  adjust?: Record<string, number>;
  curves?: Record<string, [number, number][]>;
  hueCurves?: Record<string, [number, number][]>;
  hsl?: Record<string, Record<string, number>>;
  wheels?: Record<string, Record<string, number>>;
  primaryWheels?: Record<string, Record<string, number>>;
  filter?: { id: string; title: string; grade: any };
  filterAmount?: number;
  lut?: { name: string; sha256: string; size?: number; strength?: number; skin?: number; text?: string } | null;
  schemaVersion: number;
  format: string;
  by?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SaveLookPresetInput {
  preset: unknown;
  lutText?: string;
  keepId?: boolean;
  overwrite?: boolean;
}

export interface LookPresetsStore {
  presets: LookPreset[];
  loading: boolean;
  refresh: () => Promise<void>;
  save: (input: SaveLookPresetInput) => Promise<LookPreset>;
  patch: (id: string, body: Record<string, unknown>) => Promise<LookPreset>;
  remove: (id: string) => Promise<LookPreset | null>;
}

/** Localized display name for a look preset (`names[lang]` -> `names['zh-CN']` for zh* -> `names.en` -> `name`). */
export function lookDisplayName(p: { name: string; names?: Record<string, string> }, lang: string): string {
  const names = p.names;
  if (names) {
    if (names[lang]) return names[lang]!;
    if (lang.toLowerCase().startsWith('zh') && names['zh-CN']) return names['zh-CN']!;
    if (names.en) return names.en;
  }
  return p.name;
}

const EVENT = 'openfilm.lookPresets';
let cache: LookPreset[] = [];
let loaded = false;
let inFlight: Promise<LookPreset[]> | null = null;

function publish(next: LookPreset[]): void {
  cache = next;
  loaded = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(EVENT));
  }
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (init?.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`/api/${path}`, { ...init, headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) } });
  if (!res.ok) {
    let reason = res.statusText || `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: unknown; message?: unknown };
      if (typeof data?.error === 'string' && data.error) reason = data.error;
      else if (typeof data?.message === 'string' && data.message) reason = data.message;
    } catch {
      // keep statusText fallback
    }
    throw new Error(reason);
  }
  return (await res.json()) as T;
}

function loadOnce(): Promise<LookPreset[]> {
  if (inFlight) return inFlight;
  inFlight = apiJson<{ presets: LookPreset[] }>('look-presets')
    .then(
      ({ presets }) => {
        publish(presets);
        return presets;
      },
      () => cache,
    )
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function useLookPresets(): LookPresetsStore {
  const [presets, setPresets] = React.useState<LookPreset[]>(cache);
  const [loading, setLoading] = React.useState<boolean>(!loaded);

  React.useEffect(() => {
    let alive = true;
    const sync = () => {
      if (!alive) return;
      setPresets(cache);
      setLoading(false);
    };
    window.addEventListener(EVENT, sync);
    const onFocus = () => { void loadOnce(); };
    window.addEventListener('focus', onFocus);
    if (!loaded) {
      setLoading(true);
      void loadOnce().finally(() => {
        if (alive) setLoading(false);
      });
    } else {
      sync();
    }
    return () => {
      alive = false;
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const { presets: next } = await apiJson<{ presets: LookPreset[] }>('look-presets');
      publish(next);
    } finally {
      setLoading(false);
    }
  }, []);

  const save = React.useCallback(async (input: SaveLookPresetInput) => {
    const { preset, presets: next } = await apiJson<{ preset: LookPreset; presets: LookPreset[] }>('look-presets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    publish(next);
    return preset;
  }, []);

  const patch = React.useCallback(async (id: string, body: Record<string, unknown>) => {
    const { preset, presets: next } = await apiJson<{ preset: LookPreset; presets: LookPreset[] }>(
      `look-presets/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    );
    publish(next);
    return preset;
  }, []);

  const remove = React.useCallback(async (id: string) => {
    const { presets: next, deleted } = await apiJson<{ presets: LookPreset[]; deleted?: LookPreset }>(
      `look-presets/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
    publish(next);
    return deleted ?? null;
  }, []);

  return { presets, loading, refresh, save, patch, remove };
}

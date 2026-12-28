/** Downloadable services and film effects, from studio/server/local-models.mjs. */
import React from 'react';
import { useT } from '@/i18n';

export const LOCAL_KINDS = ['asr', 'cutout', 'face', 'tracking', 'erase'] as const;
export type LocalKind = typeof LOCAL_KINDS[number];

export interface LocalDevice {
  platform: string;
  arch: string;
  cpu: string;
  totalMemoryBytes: number;
  freeDiskBytes: number | null;
  visionFreeDiskBytes: number | null;
}

export interface LocalModel {
  id: string;
  kind: LocalKind;
  name: string;
  by: string;
  site: string;
  license: string;
  /** Effect models are cached on demand, not switched on as providers. */
  vision?: boolean;
  bytes: number;
  requiredDiskBytes: number;
  memoryMb: number | null;
  compatibility: 'ok' | 'memory' | 'disk' | 'unknown' | 'tight';
  installed: boolean;
  on: boolean;
  builtIn: boolean;
  installing?: { bytes: number };
  failed?: boolean;
  error?: string;
}

interface Catalog { models: LocalModel[]; device: LocalDevice }

/** Keep one snapshot for the Services entry, store and detail page. A slow poll must not undo a later action. */
export function useLocalModels() {
  const t = useT();
  const [catalog, setCatalog] = React.useState<Catalog | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const latest = React.useRef(0);
  const run = React.useCallback(async (path = '', method = 'GET', body?: unknown, poll = false) => {
    const seq = ++latest.current;
    if (!poll) setBusy(path);
    try {
      const res = await fetch(`/api/local-models${path}`, {
        method, cache: 'no-store',
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const data = await res.json().catch(() => ({})) as Partial<Catalog> & { error?: string; code?: string };
      if (seq !== latest.current) return;
      if (!data.models || !data.device) throw new Error(data.error ?? `HTTP ${res.status}`);
      /* A rejected install includes the fresh checks. Show the reason on the affected card. */
      setCatalog({ models: data.models, device: data.device });
      if (!res.ok && data.code !== 'disk' && data.code !== 'memory') throw new Error(data.error ?? `HTTP ${res.status}`);
      setProblem(null);
    } catch (error) {
      if (seq === latest.current) setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      if (seq === latest.current) setBusy(null);
    }
  }, []);
  const refresh = React.useCallback(() => run(), [run]);
  React.useEffect(() => { void refresh(); }, [refresh]);
  const coming = catalog?.models.some((m) => m.installing) ?? false;
  React.useEffect(() => {
    if (!coming || busy !== null) return;
    let stopped = false;
    const poll = async () => {
      await run('', 'GET', undefined, true);
      if (!stopped) timer = window.setTimeout(poll, 1000);
    };
    let timer = window.setTimeout(poll, 1000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [coming, busy, run]);
  return {
    models: catalog?.models ?? null,
    device: catalog?.device ?? null,
    refresh,
    refreshing: busy === '',
    busy: busy !== null,
    problem,
    blockedReason: (model: LocalModel) => model.compatibility === 'disk' || model.compatibility === 'memory'
      ? t(`settings.local.blocked.${model.compatibility}`) : null,
    install: (id: string) => run(`/${encodeURIComponent(id)}/install`, 'POST'),
    turn: (id: string, on: boolean) => run(`/${encodeURIComponent(id)}`, 'PUT', { on }),
    remove: (id: string) => run(`/${encodeURIComponent(id)}`, 'DELETE'),
  };
}

export type LocalModelsHook = ReturnType<typeof useLocalModels>;

/** Model sizes are decimal. Small downloads include the 250 KB selfie segmenter. */
export function sizeText(bytes: number) {
  if (bytes <= 0) return '0 MB';
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${Number((bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0))} MB`;
  return `${Number((bytes / 1e9).toFixed(1))} GB`;
}

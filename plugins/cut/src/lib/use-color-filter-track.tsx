/**
 * The color filter track's data and actions: GET `/color-filters` refreshed on the film plugin's `color-filters`
 * push, `color-filter-reply` forwarded to the app host, and the POST actions wrapped as undoable steps
 * (film.record, stable event IDs for retryable inverses).
 */
import * as React from 'react';
import { mixCubeText } from 'openfilm/color';
import { readColorTexts } from './color-files';
import { buildFxCtfText } from 'openfilm/kernel/color-ledger-params';
import { projectEvents } from 'openfilm/studio';

import {
  COLOR_FILTER_ADJUST_LABELS, adjustParamAction, amountAction, colorFilterIsZh, removeAllAction, removeClipAction, toggleAction,
  type ColorFilterAction, type ColorFilterActions, type ColorFilterEntry, type ColorFilterRemoveResult,
  type ColorFilterRowToggle, stepLocked,
} from './color-filter-pills';

export interface ColorFilterTrackState {
  entries: Record<string, ColorFilterEntry>;
  avoid: unknown[];
  loaded: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export interface ColorFilterPostResult {
  ok: boolean;
  kind?: string;
  inverseAction?: ColorFilterAction;
  inverseActions?: ColorFilterAction[];
  stylesChanged?: boolean;
  noop?: boolean;
  filterId?: string;
  layerPath?: string;
  label?: string;
  origin?: ColorFilterEntry['origin'];
  amount?: number;
  affectedClipIds?: string[];
  remainingClipIds?: string[];
  summaryLabel?: string;
  [key: string]: unknown;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const colorFiltersUrl = (projectId: string) => `/api/plugins/film/projects/${encodeURIComponent(projectId)}/color-filters`;

/** POST one action, retaining a supplied event ID across transport failures. */
export async function postColorFilter(projectId: string, action: ColorFilterAction, eventId?: string): Promise<ColorFilterPostResult> {
  const res = await fetch(colorFiltersUrl(projectId), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'execute', action, eventId }),
  });
  const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; message?: string } & Record<string, unknown>;
  if (!res.ok || body?.ok !== true) throw new Error(String(body?.error ?? body?.message ?? `HTTP ${res.status}`));
  return body as ColorFilterPostResult;
}

type NotifyAgent = (request: { projectId?: string; title: string; summary?: string }) => void;

/** The ledger's color filter entries of a project, kept fresh by the film plugin's events. */
export function useColorFilterTrack(projectId: string): ColorFilterTrackState {
  const [state, setState] = React.useState<{ entries: Record<string, ColorFilterEntry>; avoid: unknown[]; loaded: boolean; error: string | null }>({
    entries: {}, avoid: [], loaded: false, error: null,
  });
  const seq = React.useRef(0);
  const load = React.useCallback(async (): Promise<void> => {
    const mine = ++seq.current;
    try {
      const res = await fetch(colorFiltersUrl(projectId), { cache: 'no-store' });
      const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; message?: string; state?: { entries?: Record<string, ColorFilterEntry>; avoid?: unknown[] } };
      if (!res.ok || body?.ok !== true) throw new Error(String(body?.error ?? body?.message ?? `HTTP ${res.status}`));
      if (mine !== seq.current) return;
      const next = body.state && typeof body.state === 'object' ? body.state : {};
      const entries = next.entries && typeof next.entries === 'object' ? next.entries : {};
      setState({ entries, avoid: Array.isArray(next.avoid) ? next.avoid : [], loaded: true, error: null });
    } catch (error) {
      if (mine !== seq.current) return;
      setState((prev) => ({ ...prev, loaded: true, error: errorText(error) }));
    }
  }, [projectId]);

  React.useEffect(() => {
    setState({ entries: {}, avoid: [], loaded: false, error: null });
    void load();
    const stop = projectEvents(projectId, (event) => {
      if (event.type !== 'plugin' || event.plugin !== 'film') return;
      const data = ((event.data as Record<string, unknown> | null | undefined) || event) as { type?: string; label?: unknown; line?: unknown };
      if (data.type === 'color-filters') {
        void load();
        return;
      }
      if (data.type === 'color-filter-reply') {
        try {
          const host = (globalThis as { openfilmHost?: { notifyAgent?: NotifyAgent } }).openfilmHost;
          host?.notifyAgent?.({
            projectId,
            title: typeof data.label === 'string' ? data.label : '',
            summary: typeof data.line === 'string' ? data.line : undefined,
          });
        } catch { /* the app host is optional */ }
      }
    });
    return () => { stop(); };
  }, [projectId, load]);

  return { ...state, refresh: load };
}

export interface ColorFilterActionHost {
  projectId: string;
  /** film.record from useFilm: one undo step, undone and redone by these calls. */
  record: (label: string, outside: { undo: () => Promise<string | null>; redo: () => Promise<string | null>; retryOnFailure?: boolean; hasApplied?: () => boolean }) => void;
  /** Reserve the step before any I/O, in the film's own save/undo queue. */
  commitParam: (label: string, outside: { undo: () => Promise<string | null>; redo: () => Promise<string | null> }) => Promise<string | null>;
  previewParam?: (entry: ColorFilterEntry, text: string | null, drag?: { key: string; value: number; trailing?: boolean }, linkedTexts?: Record<string, string>) => void;
  /** film.refresh: re-read the film now that the server wrote the new chain URLs. */
  refreshFilm?: () => void;
  /** Re-GET the color filter entries (never wait for the WebSocket alone). */
  refreshFilters: () => Promise<void>;
  notify: (message: string, kind?: 'info' | 'error') => void;
}

/** POST actions that record one undo step each and refresh both the film and the filter entries. */
export function useColorFilterActions(host: ColorFilterActionHost): ColorFilterActions {
  const { projectId, refreshFilters } = host;
  const live = React.useRef(host);
  live.current = host;

  const settle = React.useCallback(async (refreshFilm = true): Promise<void> => {
    try { await refreshFilters(); } catch { /* the hook records its own read error */ }
    if (refreshFilm) try { live.current.refreshFilm?.(); } catch { /* best effort */ }
  }, [refreshFilters]);

  // Each successful POST returns the inverse of what actually changed. This
  // includes a first edit's split and heterogeneous values on linked clips.
  const commit = React.useCallback(async (action: ColorFilterAction, label: string, finish?: (keepPreview: boolean) => void, saved?: (result: ColorFilterPostResult) => void) => {
    let next: ColorFilterAction | undefined = action;
    const execute = async () => {
      let keepPreview = false;
      try {
        if (!next) return null;
        const result = await postColorFilter(projectId, next);
        saved?.(result);
        next = result.inverseAction;
        await settle(result.stylesChanged);
        // A split starts a new revision behind the picture. Keep this draft on the old
        // frame until that revision is presented; failures and same-chain writes still release it here.
        keepPreview = !!result.stylesChanged;
        return null;
      } catch (error) {
        return errorText(error);
      } finally { finish?.(keepPreview); }
    };
    const why = await live.current.commitParam(label, { undo: execute, redo: execute });
    if (why) live.current.notify(why, 'error');
    return !why;
  }, [projectId, settle]);

  const step = React.useCallback<ColorFilterActions['step']>((action, label) => commit(action, label), [commit]);
  const toggle = React.useCallback<ColorFilterActions['toggle']>((entry, clipId, enabled) =>
    commit(toggleAction(entry.filterId, clipId, enabled), colorFilterIsZh() ? `${enabled ? '启用' : '停用'}滤镜「${entry.label}」` : `${enabled ? 'Enable' : 'Disable'} filter "${entry.label}"`), [commit]);

  const removeClip = React.useCallback(async (entry: ColorFilterEntry, clipId: string): Promise<ColorFilterRemoveResult | null> => {
    let result: ColorFilterRemoveResult | null = null;
    const ok = await commit(removeClipAction(entry.filterId, clipId),
      colorFilterIsZh() ? `删除滤镜「${entry.label}」` : `Remove filter "${entry.label}"`, undefined,
      res => { result = { affectedClipIds: res.affectedClipIds ?? [clipId], remainingClipIds: res.remainingClipIds ?? [] }; });
    return ok ? result : null;
  }, [commit]);

  const removeAll = React.useCallback((entry: ColorFilterEntry) => commit(removeAllAction(entry.filterId),
    colorFilterIsZh() ? `从全部片段移除滤镜「${entry.label}」` : `Remove filter "${entry.label}" from all clips`), [commit]);

  const toggleRow = React.useCallback(async (items: readonly ColorFilterRowToggle[]): Promise<void> => {
    if (!items.length) return;
    const id = crypto.randomUUID();
    const action = { kind: 'toggle-row', items } as const;
    let result: ColorFilterPostResult;
    try {
      result = await postColorFilter(projectId, action, id);
    } catch (error) {
      // A lost reply must not submit a previously rejected edit a second time.
      try { result = await postColorFilter(projectId, { ...action, receiptOnly: true }, id); }
      catch {
        live.current.notify(errorText(error), 'error');
        await settle();
        return;
      }
    }
    const inverse = result.inverseActions ?? [];
    if (!inverse.length) return;
    await settle();
    // A failed POST stays on top. Keep the inverses already earned for the
    // opposite direction, even if the rest of this batch needs another try.
    const redo: ColorFilterAction[] = [];
    let request: { queue: ColorFilterAction[]; id: string } | undefined;
    const replay = async (pending: ColorFilterAction[], opposite: ColorFilterAction[]) => {
      // A new edit can branch off a partial redo. The unacknowledged request
      // may have reached disk, so undo it only if the ledger has its event.
      if (request && request.queue !== pending) {
        pending.push({ kind: 'undo-step', eventId: request.id, ifCommitted: true });
        opposite.length = 0;
        request = undefined;
      }
      try {
        while (pending.length) {
          const action = pending[pending.length - 1]!;
          request ??= { queue: pending, id: crypto.randomUUID() };
          const res = await postColorFilter(projectId, action, request.id);
          request = undefined;
          pending.pop();
          if (res.inverseAction) opposite.push(res.inverseAction);
        }
        return null;
      } catch (error) { return errorText(error); }
      finally { await settle(); }
    };
    live.current.record(
      colorFilterIsZh() ? `批量启停调色滤镜（${inverse.length} 条）` : `Toggle color filters (${inverse.length})`,
      { undo: () => replay(inverse, redo), redo: () => replay(redo, inverse), retryOnFailure: true,
        hasApplied: () => request?.queue === redo || inverse.length > 0 },
    );
  }, [projectId, settle]);

  // Intermediate values stay on the stage. A newer drag owns its preview
  // until its own write completes, including during a queued undo.
  const drafts = React.useRef(new Map<string, symbol>());
  const preview = React.useCallback((targets: ColorFilterEntry[], change: (e: ColorFilterEntry) => ColorFilterEntry, drag?: { key: string; value: number; trailing?: boolean }) => {
    const ticket = Symbol();
    const finish = (keepPreview = false) => {
      for (const e of targets) {
        const ids = e.scopeClipIds.filter(id => !drafts.current.has(id) || drafts.current.get(id) === ticket);
        for (const id of ids) drafts.current.delete(id);
        if (ids.length && !keepPreview) live.current.previewParam?.({ ...e, scopeClipIds: ids }, null);
      }
    };
    try {
      if (!targets.length || stepLocked(targets)) throw new Error(colorFilterIsZh() ? '请先解锁步骤' : 'Unlock the step first');
      for (const target of targets) {
        const e = change(target);
        for (const id of e.scopeClipIds) drafts.current.set(id, ticket);
        const text = buildFxCtfText(e.baseParams, e.amount, e.filterId, { label: e.label, origin: e.origin });
        const sources = e.lutSources ?? e.linkedAfterUrls;
        if (e.amount === target.amount || !sources?.some(path => path.endsWith('.cube'))) {
          live.current.previewParam?.(target, text, drag);
          continue;
        }
        void readColorTexts(live.current.projectId, sources).then(read => {
          if (!e.scopeClipIds.every(id => drafts.current.get(id) === ticket)) return;
          const linkedTexts: Record<string, string> = {};
          for (const [i, path] of sources.entries()) {
            if (!path.endsWith('.cube')) continue;
            const cube = read(path);
            if (cube == null) throw new Error('无法读取 LUT ' + path);
            linkedTexts[e.linkedAfterUrls[i]] = e.amount === 1 ? cube : mixCubeText(cube, e.amount);
          }
          const [only] = Object.keys(linkedTexts);
          if (only && Object.keys(linkedTexts).length === 1 && !Object.keys(e.baseParams ?? {}).length) {
            live.current.previewParam?.({ ...target, layerPath: only }, linkedTexts[only], drag);
          } else live.current.previewParam?.(target, text, drag, linkedTexts);
        }).catch(error => live.current.notify(errorText(error), 'error'));
      }
      return finish;
    } catch (error) {
      finish();
      live.current.notify(errorText(error), 'error');
      return null;
    }
  }, []);

  const setAmount = React.useCallback<ColorFilterActions['setAmount']>(async (entry, clipId, amount, targets, liveOnly) => {
    const finish = preview(targets, e => ({ ...e, amount }), liveOnly ? { key: 'amount', value: amount } : undefined);
    if (!finish) return false;
    if (liveOnly) {
      if (typeof liveOnly !== 'boolean') liveOnly.current = finish;
      return true;
    }
    if (targets.every(e => e.amount === amount)) { finish(); return true; }
    return commit({ ...amountAction(entry.filterId, amount), clipId, clipIds: [clipId, ...targets.flatMap(e => e.scopeClipIds).filter(id => id !== clipId)] },
      colorFilterIsZh() ? `调整「${entry.label}」强度为 ${Math.round(amount * 100)}%` : `Filter "${entry.label}" strength ${Math.round(amount * 100)}%`, finish);
  }, [commit, preview]);

  const setParam = React.useCallback<NonNullable<ColorFilterActions['setParam']>>(async (
    entry, clipId, paramGroup, paramKey, value, opts,
  ) => {
    const targets = opts?.targets ?? [{ ...entry, scopeClipIds: [clipId] }];
    const drag = opts?.recordUndo === false && typeof value === 'number' ? { key: paramKey, value, trailing: opts.trailing } : undefined;
    const finish = preview(targets, e => ({ ...e, baseParams: { ...e.baseParams,
      [paramGroup]: { ...e.baseParams?.[paramGroup], [paramKey]: value },
    } }), drag);
    if (!finish) return false;
    if (opts?.recordUndo === false) {
      if (opts.preview) opts.preview.current = finish;
      return true;
    }
    const unchanged = targets.every(e => {
      const current = e.baseParams?.[paramGroup]?.[paramKey];
      const from = targets.length === 1 ? opts?.fromValue ?? current : current;
      return JSON.stringify(from) === JSON.stringify(value);
    });
    if (unchanged) {
      finish();
      return true;
    }
    const zh = colorFilterIsZh();
    const names = COLOR_FILTER_ADJUST_LABELS[paramKey];
    const pLabel = paramGroup === 'adjust' ? (names ? (zh ? names.zh : names.en) : paramKey) : (zh ? `曲线 ${paramKey}` : `Curve ${paramKey}`);
    return commit({ ...adjustParamAction(entry.filterId, paramGroup, paramKey, value, clipId), clipIds: [clipId, ...targets.flatMap(e => e.scopeClipIds).filter(id => id !== clipId)] },
      zh ? `调整滤镜「${entry.label}」的${pLabel}` : `Adjust filter "${entry.label}" ${pLabel}`, finish);
  }, [commit, preview]);

  const notify = React.useCallback((message: string, kind: 'info' | 'error' = 'info'): void => {
    live.current.notify(message, kind);
  }, []);

  return React.useMemo<ColorFilterActions>(() => ({ toggle, step, setAmount, removeClip, removeAll, toggleRow, setParam, notify }), [
    toggle, step, setAmount, removeClip, removeAll, toggleRow, setParam, notify,
  ]);
}

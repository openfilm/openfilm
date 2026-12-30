import * as React from 'react';
import { packSocialDraft, unpackSocialDraft } from 'openfilm/kernel/social-profiles';
import { studioHost } from '@/lib/host';
import { useCurrentAccount, onAccountChange, currentAccount } from '@/lib/community-profiles';
import { restoreVideos } from './versions.ts';
import { platforms, withAccounts, withDefaultAccounts, type Draft, type Account } from './model.ts';

import type { PlatformReport } from './metrics.ts';

type Records = { drafts: Draft[]; accounts: Account[]; reports: PlatformReport[]; revision: number };
type State = { records: Records | null; saving: boolean; error?: 'conflict' | 'failure' };
export function useOwner() {
  const account = useCurrentAccount();
  return account ? 'user:' + account : 'local';
}

// This is only a hint for the old community pages. Drafts and account labels live in the desktop store.
export const extended = (owner: string) => localStorage.getItem('openfilm.studio.multi.' + owner) === '1';

// Keep listening while the account's separate browser is open, including outside Creator Studio.
let browserOwner: string | undefined;
export function trackBrowserOwner() {
  if (browserOwner !== undefined) return;
  const account = currentAccount();
  browserOwner = account ? 'user:' + account : 'local';
  onAccountChange(next => {
    const prior = browserOwner;
    browserOwner = next ? 'user:' + next : 'local';
    if (prior && prior !== browserOwner) {
      // The unscoped leave command closes every site and its picker for the previous owner.
      void studioHost?.social?.bilibili({ op: 'leave', owner: prior }).catch(() => {});
    }
  });
}

function library(owner: string) {
  trackBrowserOwner();
  const api = studioHost!.social!;
  const listeners = new Set<() => void>();
  let state: State = { records: null, saving: false };
  let queue = Promise.resolve(true);
  // The native reviewer reads a disk snapshot. Reconcile renamed/removed
  // selections before opening review without rewriting every draft on a rename.
  const staleTargets = new Set<string>();
  function reconcile(draft: Draft, accounts: Account[]) {
    const merged = withAccounts(draft, accounts);
    if (draft.targets.some(t => t.selected && t.status === 'draft' && !merged.targets.includes(t))) staleTargets.add(draft.id);
    return merged;
  }
  let generation = 0;
  const changeKey = 'openfilm.studio.changed.' + owner;
  let typing: { draft: Draft; timer: ReturnType<typeof setTimeout> } | undefined;
  const set = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const load = async () => {
    const stamp = ++generation;
    try {
      const data = await api.load(owner);
      if (stamp !== generation) return;
      const saved = data.accounts ? JSON.parse(data.accounts) as Omit<Records, 'drafts'> : { accounts: [], reports: [], revision: 0 };
      const accounts = withDefaultAccounts(saved.accounts);
      staleTargets.clear();
      const drafts = Object.entries(data).filter(([id]) => id !== 'accounts').map(([, row]) => reconcile(restoreVideos(unpackSocialDraft(JSON.parse(row)) as Draft), accounts));
      drafts.sort((a, b) => b.updatedAt - a.updatedAt);
      const records = { ...saved, accounts, reports: saved.reports ?? [], drafts };
      remember(records);
      set({ records, error: undefined, saving: false });
    } catch {
      if (stamp === generation) set({ error: 'failure' });
    }
  };
  function remember(records: Records) {
    const key = 'openfilm.studio.multi.' + owner;
    try {
      if (records.drafts.length || records.reports.length || records.accounts.length > platforms.length) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch { /* An unavailable navigation hint does not affect the native store. */ }
  }

  // Advance locally for responsive typing. A stale revision stops the entire queue, including the open-site step.
  function write(records: Records, id: string, previous: number, row: unknown) {
    if (state.error) return Promise.resolve(false);
    if (id !== 'accounts') staleTargets.delete(id);
    const stamp = ++generation;
    set({ records, saving: true });
    queue = queue.then(async ok => {
      if (!ok) return false;
      try {
        if (!await api.save(owner, id, previous, row === null ? null : JSON.stringify(id === 'accounts' ? row : packSocialDraft(row)))) {
          set({ error: 'conflict', saving: false });
          return false;
        }
        remember(records);
        if (generation === stamp) {
          set({ saving: false });
          try { localStorage.setItem(changeKey, crypto.randomUUID()); } catch { /* Other windows can reload. */ }
        }
        return true;
      } catch {
        set({ error: 'failure', saving: false });
        return false;
      }
    });
    return queue;
  }

  function flush() {
    if (!typing) return;
    const { timer, draft } = typing;
    clearTimeout(timer);
    typing = undefined;
    void write(state.records!, draft.id, draft.revision - 1, draft);
  }

  // Separate imported post metrics from project exports. Both lists use the same CAS revision.
  function saveAccounts(patch: Partial<Pick<Records, 'accounts' | 'reports'>>) {
    flush();
    const records = state.records!;
    const next = { accounts: records.accounts, reports: records.reports, ...patch, revision: records.revision + 1 };
    const drafts = patch.accounts ? records.drafts.map(d => reconcile(d, next.accounts)) : records.drafts;
    return write({ ...records, ...next, drafts }, 'accounts', records.revision, next);
  }

  function changed(event: StorageEvent) {
    if (event.key !== changeKey || state.error || state.saving) return;
    void load();
  }

  return {
    read: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      if (!state.records && !state.error) void load();
      window.addEventListener('storage', changed);
      window.addEventListener('pagehide', flush);
      return () => {
        listeners.delete(fn);
        window.removeEventListener('storage', changed);
        window.removeEventListener('pagehide', flush);
        flush();
      };
    },
    async refreshNative() {
      flush();
      await queue;
      if (!state.error) await load();
      try { localStorage.setItem(changeKey, crypto.randomUUID()); } catch { /* Other windows can reload. */ }
    },
    async reload() {
      await queue;
      queue = Promise.resolve(true);
      await load();
    },
    // Group a burst of typing into a single disk write, including when each post has a different cover.
    edit(draft: Draft) {
      if (state.error) return;
      if (typing && typing.draft.id !== draft.id) flush();
      const records = state.records!;
      if (records.drafts.find(d => d.id === draft.id)?.revision !== draft.revision) return;
      if (typing) clearTimeout(typing.timer);
      const next = { ...draft, revision: typing ? draft.revision : draft.revision + 1, updatedAt: Date.now() };
      ++generation;
      typing = { draft: next, timer: setTimeout(flush, 180) };
      set({ records: { ...records, drafts: [next, ...records.drafts.filter(d => d.id !== draft.id)] }, saving: true });
    },
    flush,
    syncTargets(draft: Draft) {
      const records = state.records;
      if (!records || state.saving || state.error || !staleTargets.has(draft.id) || !records.drafts.includes(draft)) return;
      const next = { ...draft, revision: draft.revision + 1 };
      return write({ ...records, drafts: records.drafts.map(d => d === draft ? next : d) }, draft.id, draft.revision, next);
    },
    save(draft: Draft, remove = false) {
      flush();
      const records = state.records!;
      const current = records.drafts.find(d => d.id === draft.id);
      if ((current?.revision ?? 0) !== draft.revision) return Promise.resolve(false);
      const next = { ...withAccounts(draft, records.accounts), revision: draft.revision + 1, updatedAt: Date.now() };
      const drafts = records.drafts.filter(d => d.id !== draft.id);
      if (!remove) drafts.unshift(next);
      return write({ ...records, drafts }, draft.id, draft.revision, remove ? null : next);
    },
    async accounts(previous: Account[], accounts: Account[], select?: { draftId: string; accountId: string }) {
      if (state.records?.accounts !== previous) {
        set({ error: 'conflict' });
        return false;
      }
      if (!await saveAccounts({ accounts })) return false;
      // An explicit “add and use” is the only directory change that can select a new destination.
      if (!select) return true;
      const draft = state.records?.drafts.find(d => d.id === select.draftId);
      const target = draft?.targets.find(t => t.account.id === select.accountId && !t.removed);
      if (!draft || !target || target.status !== 'draft') return false;
      return this.save({ ...draft, targets: draft.targets.map(t => t === target ? { ...t, selected: true } : t) });
    },
    reports(reports: PlatformReport[]) {
      return saveAccounts({ reports });
    },
  };
}

export function useRecords(owner: string) {
  const store = React.useMemo(() => library(owner), [owner]);
  const state = React.useSyncExternalStore(store.subscribe, store.read);
  return { ...state, store };
}

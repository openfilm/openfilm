/**
 * What the Community said last, shown at once while it is asked again, as a social app's pages are: every read of it
 * goes to openfilm.dev (half a second to two from here), so a page that waited for each would spin every time it is
 * opened. A read here is kept by its key (in this run; `persist`: on this computer too, for the next start), given at
 * once to whoever asks for it again, and read again under them when it is older than `fresh`; the same read asked by two
 * at once is asked once. Something written (a work published, someone followed) drops what it changed (`dropCached`),
 * which is read again by whoever shows it.
 *
 * What the Community says depends on who asks (whether they liked, saved or follow something), so another OpenFilm
 * account in use (lib/community-profiles `onAccountChange`) forgets it all, but for what is kept under the account's
 * own @name (`works:mine:<name>`, that account's alone).
 */
import * as React from 'react';
import { onAccountChange } from './community-profiles.ts';

interface Entry { value: unknown; at: number }

const KEY = 'openfilm.community.cache';
/** how many reads are kept on this computer (the last ones) */
const KEPT = 40;
const memory = new Map<string, Entry>();
const persisted = new Set<string>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();

try {
  const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Array<[string, Entry]> | null;
  for (const [key, entry] of kept ?? []) if (entry && typeof entry.at === 'number') { memory.set(key, entry); persisted.add(key); }
} catch { /* nothing kept: read afresh */ }

let writing = 0;
function keep(): void {
  if (writing || typeof window === 'undefined') return;
  writing = window.setTimeout(() => {
    writing = 0;
    const out = [...memory].filter(([key]) => persisted.has(key)).slice(-KEPT);
    try { localStorage.setItem(KEY, JSON.stringify(out)); } catch { /* full or private: kept for this run */ }
  }, 400);
}
const tell = (key: string) => { for (const l of listeners.get(key) ?? []) l(); };

/* reads kept under the account's own @name: right for whichever account is in use (not one read before its name was known) */
const ACCOUNTS_OWN = 'works:mine:';
const accountsOwn = (key: string) => key.startsWith(ACCOUNTS_OWN) && key.length > ACCOUNTS_OWN.length;
onAccountChange(() => {
  const gone = [...memory.keys()].filter((key) => !accountsOwn(key));
  for (const key of gone) { memory.delete(key); persisted.delete(key); }
  /* a read begun for the account before is not kept for this one */
  for (const key of [...inflight.keys()]) if (!accountsOwn(key)) inflight.delete(key);
  keep();
  for (const key of gone) tell(key);
});

/** What was read last for `key` (undefined: never). */
export function cached<T>(key: string): T | undefined {
  return memory.get(key)?.value as T | undefined;
}

/** Keep `value` as what `key` says now (a write that answered with the new state). */
export function setCached<T>(key: string, value: T, persist = persisted.has(key)): void {
  memory.set(key, { value, at: Date.now() });
  if (persist) { persisted.add(key); keep(); }
  tell(key);
}

/** Read `key` (once, however many ask at once), keep it, tell whoever shows it. */
export function readCached<T>(key: string, load: () => Promise<T>, persist = false): Promise<T> {
  const going = inflight.get(key);
  if (going) return going as Promise<T>;
  const reading: Promise<T> = load().then((value) => {
    /* kept only while it is still the read for this key (not one the account changed under) */
    if (inflight.get(key) === reading) setCached(key, value, persist);
    return value;
  }).finally(() => { if (inflight.get(key) === reading) inflight.delete(key); });
  inflight.set(key, reading);
  return reading;
}

/** Forget what keys starting with `prefix` said: whoever shows them reads them again. */
export function dropCached(prefix: string): void {
  for (const key of [...memory.keys()]) {
    if (!key.startsWith(prefix)) continue;
    const entry = memory.get(key);
    if (entry) memory.set(key, { ...entry, at: 0 });
    tell(key);
  }
}

/**
 * What `key` says: what was read last at once (undefined: never read), read again under it when older than `fresh`
 * (and when `stamp` changes: a share ended). `failed`: the last read did not answer (what was read before stays).
 * `key` null: nothing to read yet.
 */
export function useCached<T>(key: string | null, load: () => Promise<T>, { fresh = 30_000, persist = false, stamp = 0 }: { fresh?: number; persist?: boolean; stamp?: number } = {}): { value: T | undefined; failed: boolean; reading: boolean; reload: () => void } {
  const [, setVersion] = React.useState(0);
  const [failed, setFailed] = React.useState(false);
  const [reading, setReading] = React.useState(false);
  const loadRef = React.useRef(load);
  loadRef.current = load;
  React.useEffect(() => {
    if (!key) return undefined;
    const set = listeners.get(key) ?? new Set();
    const heard = () => setVersion((n) => n + 1);
    set.add(heard);
    listeners.set(key, set);
    return () => { set.delete(heard); };
  }, [key]);
  const [again, setAgain] = React.useState(0);
  const at = key ? memory.get(key)?.at ?? -1 : -1;
  const stale = at < 0 || Date.now() - at > fresh;
  /* a reload or a new stamp is served once (then only what goes stale is read again) */
  const asked = `${again}|${stamp}`;
  const served = React.useRef(asked);
  React.useEffect(() => {
    if (!key) return undefined;
    if (!stale && served.current === asked) return undefined;
    served.current = asked;
    let live = true;
    setReading(true);
    void readCached(key, () => loadRef.current(), persist).then(() => { if (live) setFailed(false); }, () => { if (live) setFailed(true); }).finally(() => { if (live) setReading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read when the key, its age (dropped: 0), a reload or the stamp asks
  }, [key, asked, stale]);
  return { value: key ? cached<T>(key) : undefined, failed, reading, reload: () => setAgain((n) => n + 1) };
}

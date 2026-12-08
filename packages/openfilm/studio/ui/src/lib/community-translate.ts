/**
 * The Community's words put in the reader's language, fast and paid for once: each string translated is kept on this
 * computer (IndexedDB, by its target language and lib/translate-text textKey), so a post or comment read again shows
 * translated at once and costs nothing; what is asked goes in small batches, three at a time, the first smallest, so
 * the top of a page comes back first; comments are asked only once they come on screen.
 *
 * A page is translated as a whole when the reader asks once (a post and every comment under it, new ones too), or by
 * itself when it is in a language they chose to always translate; the choice is kept per page, so it is translated
 * again on the next visit and stays original when they asked for the original.
 *
 *   const page = usePageTranslated(entry, post.language);           // { on, state, set }
 *   const post = usePostTranslation({ title, about, body }, target, page.on);
 *   const comments = useCommentTranslations(list, target, page.on ? 'page' : page.state === 'off' ? 'off' : 'always');
 *   <section ref={comments.watch}>…<div data-comment={c.id}>…</div></section>
 */
import * as React from 'react';
import { translateLines, translatablePieces } from './community-tutorials';
import type { CommunityComment } from './community-social';
import { inLanguage, textKey, textLanguage, translationBatches } from './translate-text';
import { sameLanguage } from './translate-to';

/* ── translations kept on this computer ──────────────────────────────────── */

const DB_NAME = 'openfilm-translations';
const STORE = 'lines';
/** strings kept at most; past it the oldest fifth goes */
const KEPT_MOST = 20_000;
/** strings held in memory besides */
const MEMORY_MOST = 3_000;
const memory = new Map<string, string>();
let opened: Promise<IDBDatabase | null> | null = null;

function database(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE).createIndex('at', 'at'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return opened;
}

const keyOf = (language: string, text: string) => `${language}|${textKey(text)}`;
function remember(key: string, text: string) {
  memory.delete(key);
  memory.set(key, text);
  if (memory.size > MEMORY_MOST) memory.delete(memory.keys().next().value!);
}

/** The translations kept for these keys (undefined where none is). */
async function keptFor(keys: readonly string[]): Promise<Array<string | undefined>> {
  const out = keys.map((k) => memory.get(k));
  const missing = out.flatMap((v, i) => (v === undefined ? [i] : []));
  if (!missing.length) return out;
  const db = await database();
  if (!db) return out;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      for (const i of missing) {
        const req = store.get(keys[i]!);
        req.onsuccess = () => {
          const v = req.result as { text?: unknown } | undefined;
          if (typeof v?.text === 'string') { out[i] = v.text; remember(keys[i]!, v.text); }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); }
  });
  return out;
}

let pruned = false;
async function keep(pairs: ReadonlyArray<readonly [string, string]>) {
  if (!pairs.length) return;
  for (const [k, v] of pairs) remember(k, v);
  const db = await database();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const at = Date.now();
    for (const [k, v] of pairs) store.put({ text: v, at }, k);
  } catch { /* kept in memory only */ }
  if (pruned) return;
  pruned = true;
  /* once a session: past KEPT_MOST, the oldest fifth goes */
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const counted = store.count();
    counted.onsuccess = () => {
      let extra = counted.result - Math.floor(KEPT_MOST * 0.8);
      if (counted.result <= KEPT_MOST) return;
      const walk = store.index('at').openCursor();
      walk.onsuccess = () => {
        const cursor = walk.result;
        if (!cursor || extra-- <= 0) return;
        cursor.delete();
        cursor.continue();
      };
    };
  } catch { /* left as it is */ }
}

/** A translation kept in memory now, to show at once (no wait for IndexedDB). */
export const translatedNow = (text: string, language: string): string | undefined => memory.get(keyOf(language, text));

/**
 * Strings put in a language: those translated before from this computer's keep at once, the rest asked of the
 * reader's agent (lib/community-tutorials translateLines) in small batches, three at a time, the first smallest.
 * `onLines` hears the strings as they come (undefined where one has not yet). → all of them, in order.
 */
export async function translateKept(lines: readonly string[], language: string, { onLines, signal }: {
  onLines?: (lines: ReadonlyArray<string | undefined>) => void; signal?: AbortSignal;
} = {}): Promise<string[]> {
  const keys = lines.map((l) => keyOf(language, l));
  const got = await keptFor(keys);
  /* nothing to translate in it (a number, an emoji, nothing): as it is */
  lines.forEach((l, i) => { if (got[i] === undefined && !/\p{L}/u.test(l)) got[i] = l; });
  if (got.some((g) => g !== undefined)) onLines?.([...got]);
  /* each string once, however often it is there */
  const where = new Map<string, number[]>();
  lines.forEach((_, i) => { if (got[i] === undefined) where.set(keys[i]!, [...(where.get(keys[i]!) ?? []), i]); });
  const asked = [...where.values()].map((at) => at[0]!);
  if (asked.length) {
    const batches = translationBatches(asked.map((i) => lines[i]!)).map((b) => b.map((j) => asked[j]!));
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let next = 0;
    let failed: unknown = null;
    const run = async () => {
      while (next < batches.length && failed === null && !stop.signal.aborted) {
        const batch = batches[next++]!;
        try {
          const out = await translateLines(batch.map((i) => lines[i]!), language, undefined, stop.signal);
          const kept: Array<[string, string]> = [];
          batch.forEach((i, k) => {
            const text = out[k] ?? lines[i]!;
            for (const j of where.get(keys[i]!) ?? [i]) got[j] = text;
            kept.push([keys[i]!, text]);
          });
          void keep(kept);
          if (!stop.signal.aborted) onLines?.([...got]);
        } catch (e) {
          failed ??= e;
          stop.abort();
        }
      }
    };
    try { await Promise.all(Array.from({ length: Math.min(3, batches.length) }, run)); } finally { signal?.removeEventListener('abort', abort); }
    if (failed !== null) throw failed;
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  }
  return got.map((g, i) => g ?? lines[i]!);
}

/* ── what the reader chose: pages translated, languages always translated ─── */

const PAGES = 'openfilm.translatePages';
const ALWAYS = 'openfilm.translateAlways';
/** pages remembered at most, the latest kept */
const PAGES_MOST = 300;
const CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;

const hearers = new Set<() => void>();
let version = 0;
const told = () => { version += 1; for (const hear of hearers) hear(); };
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === PAGES || e.key === ALWAYS) told(); });
const subscribe = (hear: () => void) => { hearers.add(hear); return () => { hearers.delete(hear); }; };
const versionNow = () => version;

function readJson<T>(key: string, fallback: T, valid: (v: unknown) => v is T): T {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return valid(v) ? v : fallback;
  } catch { return fallback; }
}
const isPages = (v: unknown): v is Record<string, 'on' | 'off'> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isCodes = (v: unknown): v is string[] => Array.isArray(v) && v.every((c) => typeof c === 'string' && CODE.test(c));

/** The languages the reader always translates. */
export function alwaysTranslated(): string[] { return readJson(ALWAYS, [], isCodes); }

/** Always translate a language, or no longer. */
export function setAlwaysTranslated(code: string, on: boolean): void {
  const now = alwaysTranslated().filter((c) => !sameLanguage(c, code));
  try { localStorage.setItem(ALWAYS, JSON.stringify(on && CODE.test(code) ? [...now, code] : now)); } catch { /* not kept */ }
  told();
}

/** Whether the reader always translates a language, and a way to change it. */
export function useAlwaysTranslate(): { has: (code: string | null | undefined) => boolean; set: (code: string, on: boolean) => void } {
  const seen = React.useSyncExternalStore(subscribe, versionNow, versionNow);
  return React.useMemo(() => {
    const list = alwaysTranslated();
    return { has: (code: string | null | undefined) => Boolean(code && list.some((c) => sameLanguage(c, code))), set: setAlwaysTranslated };
  }, [seen]);
}

function pageState(entry: string): 'on' | 'off' | undefined {
  return readJson(PAGES, {}, isPages)[entry];
}
function setPageState(entry: string, state: 'on' | 'off') {
  const pages = readJson(PAGES, {}, isPages);
  delete pages[entry];
  pages[entry] = state;
  const keys = Object.keys(pages);
  for (const k of keys.slice(0, Math.max(0, keys.length - PAGES_MOST))) delete pages[k];
  try { localStorage.setItem(PAGES, JSON.stringify(pages)); } catch { /* not kept */ }
  told();
}

/**
 * Whether a page (a post, a work: its Community entry) is shown translated: as the reader last chose for it, else when
 * it is in a language they always translate (`language`: the page's own, when it says one).
 */
export function usePageTranslated(entry: string, language?: string | null): { on: boolean; state: 'on' | 'off' | undefined; set: (on: boolean) => void } {
  React.useSyncExternalStore(subscribe, versionNow, versionNow);
  const always = useAlwaysTranslate();
  const state = pageState(entry);
  const on = state === 'on' || (state !== 'off' && Boolean(language) && always.has(language));
  const set = React.useCallback((yes: boolean) => setPageState(entry, yes ? 'on' : 'off'), [entry]);
  return { on, state, set };
}

/* ── a post ─────────────────────────────────────────────────────────────── */

/**
 * A post put in a language while `on`: its title, its line and its words piece by piece (code and pictures as they
 * are), shown as they come, the top first. `progress` while asking; `failed` when it could not (not asked again by
 * itself till `retry`).
 */
export function usePostTranslation(post: { title: string; about: string; body: string } | null, target: string, on: boolean): {
  translated: { title: string; about: string; body: string } | null;
  progress: { done: number; all: number } | null;
  failed: unknown;
  retry: () => void;
} {
  const pieces = React.useMemo(() => (post ? translatablePieces(post.body) : null), [post]);
  const asked = React.useMemo(() => (post && pieces ? [post.title, post.about, ...pieces.filter((p) => p.translate).map((p) => p.text)] : null), [post, pieces]);
  const key = asked ? `${target}|${textKey(asked.join('\u0000'))}` : '';
  const [got, setGot] = React.useState<{ key: string; lines: ReadonlyArray<string | undefined> } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<{ key: string; error: unknown } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const failedHere = failed?.key === key;
  React.useEffect(() => {
    if (!on || !asked || failedHere) return undefined;
    const stop = new AbortController();
    setBusy(true);
    setGot((now) => (now?.key === key ? now : { key, lines: [] }));
    void translateKept(asked, target, { signal: stop.signal, onLines: (lines) => { if (!stop.signal.aborted) setGot({ key, lines }); } }).then(
      (lines) => { if (!stop.signal.aborted) setGot({ key, lines }); },
      (error: unknown) => { if (!stop.signal.aborted) setFailed({ key, error }); },
    ).finally(() => { if (!stop.signal.aborted) setBusy(false); });
    return () => { stop.abort(); setBusy(false); };
    /* `asked` is named by `key` */
  }, [on, key, failedHere, attempt]);
  const lines = React.useMemo(() => (got?.key === key ? got.lines : []), [got, key]);
  const done = lines.filter((l) => l !== undefined).length;
  /* the same object till more comes, so the page parses it once a batch */
  const translated = React.useMemo(() => {
    if (!on || !post || !pieces || !lines.some((l) => l !== undefined)) return null;
    let i = 2;
    return { title: lines[0] ?? post.title, about: lines[1] ?? post.about, body: pieces.map((p) => (p.translate ? lines[i++] ?? p.text : p.text)).join('\n') };
  }, [on, post, pieces, lines]);
  return {
    translated,
    progress: on && busy && asked ? { done, all: asked.length } : null,
    failed: failedHere ? failed.error : null,
    retry: () => { setFailed(null); setAttempt((n) => n + 1); },
  };
}

/* ── comments ───────────────────────────────────────────────────────────── */

/** A comment's words put in the reader's language: busy while asked; `original` when they asked to see it as written. */
export interface CommentTranslation { text?: string; busy?: boolean; original?: boolean; by?: 'asked' | 'page' }

const everyComment = (list: readonly CommunityComment[]): CommunityComment[] => list.flatMap((c) => [c, ...everyComment(c.replies ?? [])]);

/**
 * Comments put in the reader's language. `mode`: 'page' translates every one not in it as it comes on screen; 'always'
 * those in a language the reader always translates; 'off' none by itself. One can be asked alone too (`translate`).
 * `watch`: the ref of the element holding them, each in a `[data-comment]` element. `foreign`: some are surely in
 * another language.
 */
export function useCommentTranslations(list: readonly CommunityComment[] | null, target: string, mode: 'page' | 'always' | 'off'): {
  translations: Readonly<Record<string, CommentTranslation>>;
  translate: (c: CommunityComment, original?: boolean) => void;
  watch: (el: HTMLElement | null) => void;
  foreign: boolean;
  failed: unknown;
} {
  const [translations, setTranslations] = React.useState<Record<string, CommentTranslation>>({});
  const [failed, setFailed] = React.useState<unknown>(null);
  const always = useAlwaysTranslate();
  const all = React.useMemo(() => new Map(everyComment(list ?? []).map((c) => [c.id, c])), [list]);
  const foreign = React.useMemo(() => [...all.values()].some((c) => !c.removed && c.body && inLanguage(c.body, target) === 'other'), [all, target]);
  /* the latest of everything the observer and the queue read */
  const now = React.useRef({ all, target, mode, always, translations });
  now.current = { all, target, mode, always, translations };
  const onScreen = React.useRef(new Set<string>());
  const asking = React.useRef(new Set<string>());
  const timer = React.useRef<number | null>(null);
  /* a failure stops it asking by itself until the reader asks, or the mode changes */
  const stopped = React.useRef(false);

  /* another language chosen: what was put in the one before is not shown as this one's */
  React.useEffect(() => { setTranslations({}); asking.current.clear(); }, [target]);

  const ask = React.useCallback((ids: readonly string[], by: 'asked' | 'page') => {
    const { all: comments, target: language } = now.current;
    const asked = ids.map((id) => comments.get(id)).filter((c): c is CommunityComment => Boolean(c?.body));
    if (!asked.length) return;
    for (const c of asked) asking.current.add(c.id);
    /* those in memory at once; the rest busy till they come */
    setTranslations((had) => {
      const next = { ...had };
      for (const c of asked) {
        const text = translatedNow(c.body, language);
        next[c.id] = text !== undefined ? { text, by } : { ...next[c.id], busy: true, by };
      }
      return next;
    });
    const lines = asked.map((c) => c.body);
    void translateKept(lines, language, {
      onLines: (got) => setTranslations((had) => {
        const next = { ...had };
        asked.forEach((c, i) => { const text = got[i]; if (text !== undefined && next[c.id]?.text === undefined) next[c.id] = { text, by }; });
        return next;
      }),
    }).then(() => undefined, (e: unknown) => {
      stopped.current = by === 'page';
      setFailed(e);
      setTranslations((had) => {
        const next = { ...had };
        for (const c of asked) if (next[c.id]?.busy) delete next[c.id];
        return next;
      });
    }).finally(() => { for (const c of asked) asking.current.delete(c.id); });
  }, []);

  /* the comments on screen that want translating, asked together */
  const flush = React.useCallback(() => {
    timer.current = null;
    const { all: comments, target: language, mode: m, always: a, translations: had } = now.current;
    if (m === 'off' || stopped.current) return;
    const ids = [...onScreen.current].filter((id) => {
      const c = comments.get(id);
      if (!c || c.removed || !c.body || had[id]?.text !== undefined || had[id]?.busy || asking.current.has(id)) return false;
      if (m === 'page') return inLanguage(c.body, language) !== 'same';
      const lang = textLanguage(c.body);
      return Boolean(lang && a.has(lang) && !sameLanguage(lang, language));
    });
    if (ids.length) ask(ids, 'page');
  }, [ask]);
  const soon = React.useCallback(() => { if (timer.current === null) timer.current = window.setTimeout(flush, 60); }, [flush]);
  React.useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  /* the mode changed: a page translated shows its translations again, one shown original hides them */
  React.useEffect(() => {
    stopped.current = false;
    setTranslations((had) => {
      let changed = false;
      const next: Record<string, CommentTranslation> = {};
      for (const [id, s] of Object.entries(had)) {
        const original = s.by === 'page' && s.text !== undefined ? mode === 'off' : s.original;
        changed ||= original !== s.original;
        next[id] = { ...s, original };
      }
      return changed ? next : had;
    });
    soon();
  }, [mode, soon]);
  /* new comments, or the list read anew */
  React.useEffect(() => { soon(); }, [all, always, soon]);

  /* which comments are on screen (and a screen below it), as they come and go */
  const observer = React.useRef<IntersectionObserver | null>(null);
  const mutations = React.useRef<MutationObserver | null>(null);
  const watch = React.useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    mutations.current?.disconnect();
    onScreen.current.clear();
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((seen) => {
      for (const e of seen) {
        const id = (e.target as HTMLElement).dataset.comment;
        if (!id) continue;
        if (e.isIntersecting) onScreen.current.add(id); else onScreen.current.delete(id);
      }
      soon();
    }, { rootMargin: '400px 0px' });
    const watched = new WeakSet<Element>();
    const scan = () => {
      for (const node of el.querySelectorAll<HTMLElement>('[data-comment]')) if (!watched.has(node)) { watched.add(node); io.observe(node); }
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(el, { childList: true, subtree: true });
    observer.current = io;
    mutations.current = mo;
  }, [soon]);

  const translate = React.useCallback((c: CommunityComment, original?: boolean) => {
    const had = now.current.translations[c.id];
    if (had?.text !== undefined) { setTranslations((n) => ({ ...n, [c.id]: { ...had, original: Boolean(original) } })); return; }
    stopped.current = false;
    setFailed(null);
    ask([c.id], 'asked');
  }, [ask]);

  return { translations, translate, watch, foreign, failed };
}

/** Whether a comment's translation differs from its words (one already in the reader's language comes back the same). */
export const translatedDiffers = (said: CommentTranslation | undefined, body: string): said is CommentTranslation & { text: string } =>
  Boolean(said?.text !== undefined && said.text.trim() !== body.trim());

/**
 * Free footage (免费素材): photos and clips of the open collections and free sites, looked for in all of them at once
 * and seen here before anything is downloaded (studio/server/stock.mjs). What comes back is laid out once: the first
 * answers side by side, the best of each site first, those of a slow one under them, so nothing seen moves.
 *
 * One that is taken is downloaded then: into a film, or into one's own library, whose it is and under what with it.
 */
import * as React from 'react';
import type { Language } from '@/i18n';
import { inEnglish } from './stock-words';

/** A photo or a clip found at one of the free sites. */
export interface Stock {
  uid: string;
  /** the site it is at, and what it is called there */
  service: string;
  pick: string;
  kind: 'image' | 'video';
  title: string;
  /** its page, whose it is, under what */
  page: string;
  credit: string;
  license?: string | undefined;
  note?: string | undefined;
  thumb: string;
  /** a small file of a clip, to see it move */
  preview?: string | undefined;
  w?: number | undefined;
  h?: number | undefined;
  durationMs?: number | undefined;
  /** what it was found by */
  words: string;
  /** its colours, shown while the picture is on its way (lib/stock-chosen) */
  tint?: string | undefined;
}
export type StockKind = Stock['kind'];
export interface StockSite { id: string; /** in each language */ title: Readonly<Record<string, string>>; kinds: readonly StockKind[]; ready: boolean; keysUrl?: string | undefined }
/** What a site is called. */
export const siteName = (site: StockSite | undefined, language: Language, id = ''): string => site?.title[language] ?? site?.title.en ?? id;

/** The sites that search in English only: what is typed is asked of them in English. */
const ENGLISH_ONLY: ReadonlySet<string> = new Set(['wikimedia-commons', 'nasa', 'internet-archive']);
/** Whole old films, found by any word said in them: after what the others have. */
const LAST = 'internet-archive';
/** How long the first answers are waited for together, once one is in: a site that takes longer comes after them. */
const TOGETHER = 1500;

/* ── the sites ── */
let sites: readonly StockSite[] | null = null;
let readingSites: Promise<void> | null = null;
const siteListeners = new Set<() => void>();
type Listed = { services: { id: string; title: Record<string, string>; verbs: string[]; ready: boolean; keysUrl?: string }[] };
const readSites = () => (readingSites ??= fetch('/api/library/stock', { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<Listed> : Promise.reject(new Error('stock')))).then(({ services }) => {
  const next = services.map(({ id, title, verbs, ready, keysUrl }): StockSite => ({ id, title, ready, keysUrl, kinds: [...(verbs.includes('image-search') ? ['image' as const] : []), ...(verbs.includes('video-search') ? ['video' as const] : [])] }));
  if (JSON.stringify(next) === JSON.stringify(sites)) return;
  sites = next;
  for (const fn of siteListeners) fn();
}).catch(() => { /* the ones known stay */ }).finally(() => { readingSites = null; }));

/** The free sites there are, those with no key of the person's yet among them; null: not read yet. Read again as the window comes back: a key may have been given. */
export function useStockSites(): readonly StockSite[] | null {
  const now = React.useSyncExternalStore((fn) => { siteListeners.add(fn); return () => { siteListeners.delete(fn); }; }, () => sites, () => null);
  React.useEffect(() => {
    void readSites();
    const back = () => void readSites();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);
  return now;
}

/* ── looking ── */
export interface StockAsk {
  /** in the person's words */
  words: string;
  /** the same in English, when it is known better than word by word (a subject of the page's own); by site, when each has it under other words */
  english?: string | Readonly<Record<string, string>> | undefined;
  /** photos, clips; none: both */
  kind?: StockKind | '' | undefined;
  /** only these sites, or all but these */
  only?: readonly string[] | undefined;
  without?: readonly string[] | undefined;
}
export interface StockLook {
  finds: readonly Stock[];
  /** still being asked for */
  busy: boolean;
  /** there are more pages of it */
  more: boolean;
  /** every site it was asked of failed */
  failed: boolean;
}
type Answer = { finds: { pick: string; title: string; page: string; credit: string; license?: string; note?: string; thumb: string; preview?: string; dur: number | null; w: number | null; h: number | null }[]; more: boolean };
interface Source { site: string; kind: StockKind; page: number; more: boolean }
interface Kept { look: StockLook; sources: Source[]; seen: Set<string>; asked: boolean; stop: AbortController }

const NONE: StockLook = { finds: [], busy: true, more: false, failed: false };
const looks = new Map<string, Kept>();
const lookListeners = new Set<() => void>();
const tellLooks = () => { for (const fn of lookListeners) fn(); };

/** One of each list in turn, the first of each first: no site has the page to itself. */
export function woven<T>(lists: readonly (readonly T[])[]): T[] {
  const all: T[] = [];
  for (let at = 0; lists.some((list) => at < list.length); at++) for (const list of lists) if (at < list.length) all.push(list[at]!);
  return all;
}

async function askOne({ site, kind, page }: Source, { words, english }: StockAsk, language: Language, signal: AbortSignal): Promise<{ finds: Stock[]; more: boolean }> {
  if (!navigator.onLine) throw new Error('offline');
  const open = ENGLISH_ONLY.has(site);
  const q = open ? (typeof english === 'object' ? english[site] : english) ?? inEnglish(words, language) : words;
  const response = await fetch(`/api/library/stock/${encodeURIComponent(site)}?${new URLSearchParams({ kind, q, page: String(page), lang: open ? 'en' : language })}`, { signal });
  if (!response.ok) throw new Error('look');
  const { finds, more } = await response.json() as Answer;
  return { more, finds: finds.map((find) => ({
    uid: `${site}:${kind}:${find.pick}`, service: site, pick: find.pick, kind, title: find.title, page: find.page, credit: find.credit, license: find.license, note: find.note, thumb: find.thumb, preview: find.preview,
    w: find.w ?? undefined, h: find.h ?? undefined, durationMs: find.dur ? find.dur * 1000 : undefined, words: q,
  })) };
}

/** Ask the next page of every site that has one. What comes is put after what is there. */
async function ask(kept: Kept, asked: StockAsk, language: Language): Promise<void> {
  const next = kept.sources.filter((source) => source.more);
  if (!next.length) return;
  kept.look = { ...kept.look, busy: true };
  tellLooks();
  const waiting = new Map<Source, Stock[]>();
  let failed = 0;
  let left = next.length;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const place = (last: boolean) => {
    clearTimeout(timer);
    timer = undefined;
    /* in the sites' own order, whichever answered first */
    const came = (last: boolean) => woven(next.filter((source) => (source.site === LAST) === last).map((source) => waiting.get(source) ?? []));
    const fresh = [...came(false), ...came(true)].filter((find) => !kept.seen.has(find.uid) && kept.seen.add(find.uid));
    waiting.clear();
    kept.look = { finds: fresh.length ? [...kept.look.finds, ...fresh] : kept.look.finds, busy: !last, more: kept.sources.some((source) => source.more), failed: last && failed === next.length && !kept.look.finds.length && !fresh.length };
    tellLooks();
  };
  await Promise.all(next.map(async (source) => {
    try {
      const { finds, more } = await askOne(source, asked, language, kept.stop.signal);
      source.page += 1;
      source.more = more && finds.length > 0;
      waiting.set(source, finds);
      if (finds.length) timer ??= setTimeout(() => place(false), TOGETHER);
    } catch { source.more = false; failed += 1; }
    left -= 1;
    if (!left) place(true);
  }));
}

const keyOf = ({ words, english, kind }: StockAsk, ready: readonly string[], language: Language) => JSON.stringify([words.toLowerCase(), english ?? '', kind ?? '', ready, language]);

/**
 * What the free sites have for some words, asked as soon as `on`. `next` asks for more of it, `again` for all of it
 * once more (nothing answered). Kept while the window is open: gone back to, it is as it was left.
 */
export function useStock(asked: StockAsk | null, language: Language, on = true): StockLook & { next: () => void; again: () => void } {
  const all = useStockSites();
  const known = asked && all ? all.filter((site) => site.ready && (!asked.only || asked.only.includes(site.id)) && !asked.without?.includes(site.id)) : null;
  const key = asked && known ? keyOf(asked, known.map((site) => site.id), language) : '';
  const latest = React.useRef({ asked, known });
  latest.current = { asked, known };
  const look = React.useSyncExternalStore((fn) => { lookListeners.add(fn); return () => { lookListeners.delete(fn); }; }, () => looks.get(key)?.look ?? NONE, () => NONE);
  const begin = React.useCallback((fresh: boolean) => {
    const { asked: what, known: from } = latest.current;
    if (!key || !what || !from) return;
    let kept = looks.get(key);
    if (kept && !fresh) return;
    kept?.stop.abort();
    const sources = from.flatMap((site) => site.kinds.filter((kind) => !what.kind || kind === what.kind).map((kind): Source => ({ site: site.id, kind, page: 1, more: true })));
    kept = { look: sources.length ? NONE : { ...NONE, busy: false }, sources, seen: new Set(), asked: true, stop: new AbortController() };
    looks.set(key, kept);
    void ask(kept, what, language);
  }, [key, language]);
  React.useEffect(() => { if (on) begin(false); }, [on, begin]);
  return React.useMemo(() => ({
    ...look,
    next: () => { const kept = looks.get(key); const what = latest.current.asked; if (kept && what && !kept.look.busy && kept.look.more) void ask(kept, what, language); },
    again: () => begin(true),
  }), [look, key, language, begin]);
}

/* ── taking one ── */
/** Download one, into a film (`project`) or one's own library (`folder` of it). */
export async function getStock(one: Stock, to: { project: string } | { folder: string }, signal?: AbortSignal): Promise<string> {
  const response = await fetch(`/api/library/stock/${encodeURIComponent(one.service)}${'project' in to ? `?project=${encodeURIComponent(to.project)}` : ''}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, ...(signal ? { signal } : {}),
    body: JSON.stringify({ kind: one.kind, pick: one.pick, q: one.words, name: one.title, ...('folder' in to ? { folder: to.folder } : {}) }),
  });
  const answer = await response.json().catch(() => ({})) as { path?: string; error?: string };
  if (!response.ok || !answer.path) throw new Error(answer.error ?? 'stock');
  return answer.path;
}

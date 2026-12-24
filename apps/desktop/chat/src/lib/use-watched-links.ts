import React from 'react';
import type { StudioHost } from 'openfilm/studio-ui/lib/host.ts';
import type { Reference } from 'openfilm/studio-ui/lib/references.ts';
import { createWatching, type Watched, type Watching } from 'openfilm/studio-ui/lib/watching.ts';
import { useT } from '@/i18n';
import { videoLinkOf, videoTag } from './watched-links';

const player = () => (window as unknown as { openfilmHost?: Pick<StudioHost, 'web'> }).openfilmHost?.web?.watch;
async function ask<T>(path: string, body?: unknown): Promise<T> {
  const said = await fetch(`/api/watched${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!said.ok) throw new Error(String(said.status));
  return said.json() as Promise<T>;
}

/* each link is watched by itself: one that was sent goes on, as the agent waits for it, while the next is written about */
const watchers = new Map<string, ReturnType<typeof createWatching>>();
const sent = new Set<string>();
/** The file each is told of in once it is done, by its link. */
const places = new Map<string, string>();
let known: ReadonlyMap<string, Watching> = new Map();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const now = () => known;

function begin(link: string): void {
  let one = watchers.get(link);
  if (!one) {
    const made = one = createWatching(() => ({ play: player(), had: (of) => ask<Watched | null>(`?page=${encodeURIComponent(of)}`), apart: () => Promise.reject(new Error('not a file')) }));
    watchers.set(link, made);
    made.subscribe(() => {
      const next = new Map(known), it = made.get();
      if (it) next.set(link, it); else next.delete(link);
      known = next;
      for (const listener of listeners) listener();
    });
  }
  one.begin(link);
  if (!places.has(link)) void ask<{ about: string }>('/place', { page: link }).then(({ about }) => { places.set(link, about); }, () => {});
}
/** Its tag was taken out of the message again: it is given up, unless an agent waits for it. */
const leave = (link: string): void => { if (!sent.has(link)) watchers.get(link)?.end(); };
const tagNow = (link: string, words: Parameters<typeof videoTag>[3]) => videoTag(link, known.get(link) ?? null, places.get(link) ?? '', words);

/**
 * The videos the message being written names by their links (watched-links), each played through while one writes.
 * `tags`: those of the message; `change`: more is known of one.
 */
export function useWatchedLinks(tags: readonly (Reference | undefined)[], change: (link: string, tag: Reference) => void) {
  const t = useT();
  const words = React.useMemo(() => ({ site: t('refCard.site'), by: t('refCard.by'), length: t('refCard.length'), shots: t('refCard.shots'), coming: t('project.watchedComing'), here: t('project.watchedHere'), none: t('project.watchedNone') }), [t]);
  const all = React.useSyncExternalStore(subscribe, now);
  const links = tags.flatMap((tag) => (tag?.kind === 'watched' && tag.link ? [tag.link] : [])), named = links.join(' ');
  const had = React.useRef<readonly string[]>([]);
  React.useEffect(() => {
    for (const link of had.current) if (!links.includes(link)) leave(link);
    had.current = links;
    if (player()) for (const link of links) begin(link);
  }, [named]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => () => { for (const link of had.current) leave(link); }, []);
  /* a tag has the title, the length and the shots as they come to be known, not each moment of the playing */
  const news = links.map((link) => { const it = all.get(link); return `${it?.state} ${it?.seen?.title} ${it?.watched?.id}`; }).join('\n');
  React.useEffect(() => { for (const link of links) if (all.has(link)) change(link, tagNow(link, words)); }, [named, news, words]); // eslint-disable-line react-hooks/exhaustive-deps

  const pasted = React.useCallback((data: DataTransfer): Reference[] => {
    const link = player() ? videoLinkOf(data.getData('text/plain')) : '';
    return link ? [tagNow(link, words)] : [];
  }, [words]);
  const playing = links.filter((link) => { const state = all.get(link)?.state; return state && state !== 'known' && state !== 'failed'; }).join(' ');
  const state = React.useCallback((id: string) => (playing.split(' ').includes(id) ? 'pending' as const : null), [playing]);
  return {
    /** the tag of the video whose link is all that was pasted or let go of here */
    pasted,
    /** 'pending': it is still being played */
    state,
    /** what goes with the message, as it is known the moment it is sent */
    sent: (refs: Reference[]): Reference[] => refs.map((ref) => {
      const link = ref.kind === 'watched' && ref.link ? ref.link : '';
      if (!known.has(link)) return ref;
      sent.add(link);
      return tagNow(link, words);
    }),
  };
}

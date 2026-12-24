import * as React from 'react';
import { byIds } from './community-feed.ts';

export { workScore } from '../../../../src/community-match.mjs';

export interface SearchCreator { name: string; displayName: string; avatar: string | null }
export interface CommunityMatches {
  films: string[];
  posts: string[];
  skills: string[];
  plugins: string[];
  packs: string[];
  creators: SearchCreator[];
}

export function useCommunitySearch(term: string) {
  const [response, setResponse] = React.useState<{ term: string; matches: CommunityMatches | null } | null>(null);
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    if (!term) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/community/search?${new URLSearchParams({ q: term })}`, { signal: request.signal });
        if (!res.ok) throw new Error(String(res.status));
        const matches: CommunityMatches = await res.json();
        /* films and posts it found past what the Community's index carries, read so the results show them (lib/community-feed) */
        if (Array.isArray(matches.films)) void byIds('films', matches.films);
        if (Array.isArray(matches.posts)) void byIds('posts', matches.posts);
        if (!request.signal.aborted) setResponse({ term, matches });
      } catch {
        if (!request.signal.aborted) setResponse({ term, matches: null });
      }
    }, 160);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [term, retry]);
  return {
    term, matches: response?.term === term ? response.matches : null,
    pending: Boolean(term) && response?.term !== term,
    failed: response?.term === term && !response.matches,
    retry: () => { setResponse(null); setRetry(at => at + 1); },
  };
}

export type CommunitySearchState = ReturnType<typeof useCommunitySearch>;

/** Put an exact account or display-name result above similarly named works. */
export function orderSearchGroups<T extends { key: string }>(groups: T[], query: string, creators: readonly SearchCreator[]): T[] {
  const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
  const term = normalize(query);
  if (!term.startsWith('@') && !creators.some(creator => normalize(creator.name) === term || normalize(creator.displayName) === term)) return groups;
  return [...groups.filter(group => group.key === 'creators'), ...groups.filter(group => group.key !== 'creators')];
}

/** The server supplies rank and IDs. Each card is drawn from the same catalog as its detail page. */
export function searchHits<T>(ids: readonly string[], items: readonly T[], keysOf: (item: T) => string | readonly string[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const keys = keysOf(item);
    for (const key of typeof keys === 'string' ? [keys] : keys) byId.set(key.toLowerCase(), item);
  }
  return [...new Set(ids.flatMap(id => {
    const item = byId.get(id.toLowerCase());
    return item === undefined ? [] : [item];
  }))];
}

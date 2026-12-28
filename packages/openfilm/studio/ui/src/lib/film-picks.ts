/**
 * The films the Community puts forward (精选推荐), the same wherever they are shown: the home's, and the row under a film's
 * page. Those chosen in the console come first, the banner's before the films', then the rest as they are listed.
 */
import * as React from 'react';
import { homeFirst, type Featured } from './community-featured';
import { useCommunityIndexEra } from './community-live';
import { exampleEntry } from './community-social';
import type { FilmExample } from './film-pages';
import { seenFeatured, sourcesApi } from './project-sources';

/** What the console puts forward, as last seen at once, read again when what the Community lists changes. */
export function useFeatured(): Featured | null {
  const [featured, setFeatured] = React.useState(seenFeatured);
  const era = useCommunityIndexEra();
  React.useEffect(() => {
    let live = true;
    void sourcesApi.featured().then((next) => { if (live) setFeatured(next); }, () => {});
    return () => { live = false; };
  }, [era]);
  return featured;
}

/** A film as the console names it. */
export const pickEntry = (film: FilmExample): string => exampleEntry({ ...film, owner: film.owner ?? '' });

export function picksFirst(films: readonly FilmExample[], featured: Featured | null): FilmExample[] {
  const chosen = featured?.homeItems;
  return homeFirst(films, pickEntry, [...(chosen?.hero ?? []), ...(chosen?.films ?? [])]);
}

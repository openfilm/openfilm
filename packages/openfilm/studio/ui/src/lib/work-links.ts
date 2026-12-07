/**
 * A work's page on openfilm.dev, for its link and for sharing it: by the entry the Community lists it under. The
 * site keeps these addresses whatever else it changes (internal/community-contribution-lifecycle.md §11).
 */
export function workUrl(entry: string): string {
  const colon = entry.indexOf(':');
  const kind = entry.slice(0, colon);
  const path = entry.slice(colon + 1).split('/').map(encodeURIComponent).join('/');
  if (kind === 'example') return `https://openfilm.dev/films/${path}`;
  if (kind === 'pack') return `https://openfilm.dev/packs/${path}`;
  if (kind === 'tutorial') return `https://openfilm.dev/tutorials/${path}`;
  if (kind === 'skill') return `https://openfilm.dev/skills/${path}`;
  if (kind === 'user') return `https://openfilm.dev/@${path}`;
  return 'https://openfilm.dev/';
}

/** A maker's collection of films on openfilm.dev, by its id as the Community's index carries it. */
export const collectionUrl = (id: string): string => `https://openfilm.dev/collections/${encodeURIComponent(id.toLowerCase())}`;

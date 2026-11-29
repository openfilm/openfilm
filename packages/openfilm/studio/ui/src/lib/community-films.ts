import type { Example } from './project-sources';

export const ALL_FILMS = '*';

export function filmCategory(category: string | null): string {
  return category === 'music-video' ? 'music' : category ?? '';
}

export function filmCategoryLabel(category: string | null, t: (key: string) => string): string {
  const kind = filmCategory(category);
  if (!kind) return t('assetDrawer.examplesOther');
  const key = `gallery.cat.${kind}`;
  const label = t(key);
  return label === key ? kind : label;
}

export function filmCategories(films: readonly Example[], t: (key: string) => string) {
  const kinds = [...new Set(films.map(film => filmCategory(film.category)))];
  return [
    { key: ALL_FILMS, label: t('communityHome.profileAll') },
    ...kinds.sort((a, b) => Number(!a) - Number(!b)).map(key => ({ key, label: filmCategoryLabel(key, t) })),
  ];
}

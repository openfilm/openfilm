// @ts-check
import { footageText } from '../../src/i18n/community-footage.mjs';

/** Historical, offline catalogs may still contain the single, combined CC0 release.
 * Restore its original three packs only when every original file is present. Keep the
 * catalog's validated paths, file revisions, credits and blobs intact. */
export const combinedFootage = 'riverisbuilding/footage';
const collections = [
  {
    id: 'riverisbuilding/city-textures',
    ...footageText.cityTextures,
    slugs: 'skyline-day-to-night city-lights-night city-sunrise-timelapse chain-bridge-night harbour-lights-night skyscrapers-sky escalators-underground spiral-staircase espresso-from-above candy-texture marble-texture weathered-wood rusty-chain old-brick-wall'.split(' '),
  },
  {
    id: 'riverisbuilding/earth-space',
    ...footageText.earthSpace,
    slugs: 'iss-ocean-clouds iss-sahara-curve iss-red-sea iss-desert-limb iss-into-night aurora-from-orbit earth-night-globe moon-phases sun-flare artemis-launch hubble-deep-field earthrise blue-marble'.split(' '),
  },
  {
    id: 'riverisbuilding/nature-landscapes',
    ...footageText.natureLandscapes,
    slugs: 'lava-fountain lava-river-aerial lava-night geyser-steam hot-spring-timelapse geyser-basin-steam waterfall-cliff canyon-river joshua-tree-timelapse ocean-waves lightning-storm moose-frosty-morning foggy-meadow-sunrise canyon-arch-sunrise grand-canyon-panorama denali-peak'.split(' '),
  },
];
export const footagePacks = collections.map(p => p.id);

/** @param {import('./community-library.mjs').Catalog} catalog */
export function restoreFootage(catalog) {
  const original = catalog.packs.find(p => p.id === combinedFootage);
  if (!original || original.retired || original.version !== 1 || original.license !== 'CC0-1.0' ||
      original.items.length !== 43 || catalog.packs.some(p => footagePacks.includes(p.id))) return catalog;
  const files = new Map(catalog.items.filter(it => it.group === original.id && it.kind === 'file' && it.cat === 'media')
    .map(it => [it.cid, it]));
  if (files.size !== 43 || !collections.every(p => p.slugs.every(slug => files.has('media/' + slug)))) return catalog;
  const packs = collections.map(({ id, name, about, slugs }) => ({
    id, name, by: original.by, license: original.license, version: original.version, about: about.en,
    words: { source: 'en', machine: {}, about },
    ...(original.at ? { at: original.at } : {}),
    items: slugs.map(slug => {
      const item = /** @type {import('./community-library.mjs').Item} */ (files.get('media/' + slug));
      item.group = id;
      return item.id;
    }),
  }));
  catalog.packs.splice(catalog.packs.indexOf(original), 1, ...packs);
  catalog.groups.media = (catalog.groups.media ?? []).flatMap(g => g.id === original.id
    ? packs.map(({ id, name, by }) => ({ id, name, by })) : [g]);
  catalog.starter = catalog.starter.flatMap(id => id === original.id ? footagePacks : [id]);
  return catalog;
}

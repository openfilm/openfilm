import type { LibraryKind, LibraryRowKind } from './library-kinds.ts';

/** Shared order for the library tree, its pickers and submission filters. */
export const SUBJECTS = ['person', 'avatar', 'place', 'object', 'product', 'brand', 'style', 'other'] as const;
export const MATERIALS = ['template', 'text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'] as const;

/** The three destinations in the app sidebar. Each keeps an existing library route as its landing page. */
export const ASSET_SECTIONS = [
  { id: 'files', kind: 'files' },
  { id: 'subjects', kind: 'role' },
  { id: 'materials', kind: 'template' },
] as const satisfies readonly { id: string; kind: LibraryRowKind }[];

export type AssetSection = (typeof ASSET_SECTIONS)[number]['id'];

export function assetSection(kind: LibraryKind): AssetSection {
  if (kind === 'files') return 'files';
  if (kind === 'role' || kind === 'brand') return 'subjects';
  return 'materials';
}

import type { LibraryKind, LibraryRowKind } from './library-kinds.ts';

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

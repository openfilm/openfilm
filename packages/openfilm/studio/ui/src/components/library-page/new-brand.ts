import { cell } from './cell';

/** What it is begun of: a logo, a file of this computer (`logo`) or one of the library (`own`, at `path` on this computer); the address of its site, read at once. */
export interface BrandOf { logo?: File | undefined; own?: { file: string; path: string }; site?: string }
/** Asked for: a new brand (BrandNew.tsx). `named`: with its name to begin with. */
export const newBrandCell = cell<(BrandOf & { named?: boolean }) | null>(null);
export const newBrand = (of: BrandOf & { named?: boolean } = {}): void => newBrandCell.set(of);

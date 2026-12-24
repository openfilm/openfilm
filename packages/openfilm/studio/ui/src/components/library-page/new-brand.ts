import { cell } from './cell';

/** Asked for: a new brand (BrandNew.tsx), of a logo dropped on the page when there is one. `named`: with its name to begin with. */
export const newBrandCell = cell<{ logo?: File; named?: boolean } | null>(null);
export const newBrand = (logo?: File): void => newBrandCell.set(logo ? { logo } : {});

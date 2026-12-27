/**
 * The folders of the library the app made itself: a brand's things (品牌) have a page of their own in the Library, so
 * they are not listed among one's own footage, though they are files like any other, on one's own disk; what an earlier
 * version kept to look at is a folder like the others, only called in one's own language.
 */
import { SAVED } from './saved';

/** Videos and pictures an earlier version saved to look at and learn from. */
export const LIKED = `${SAVED}/OpenFilm Inspiration`;
/** Brands: each a folder of its things (studio/server brands.mjs). */
export const BRANDS = `${SAVED}/OpenFilm Brands`;

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
export const isKeptAside = (path: string): boolean => under(path, BRANDS);

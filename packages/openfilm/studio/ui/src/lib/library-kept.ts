/**
 * The folders of the library that hold what has a page of its own in the Library: what one saved to look at (灵感) and
 * a brand's things (品牌). Files like any other, on one's own disk, only not listed among one's own footage.
 */
import { SAVED } from './saved';

/** Inspiration: videos and pictures saved to look at and learn from, never to go into a film. */
export const LIKED = `${SAVED}/OpenFilm Inspiration`;
/** Brands: each a folder of its things (studio/server brands.mjs). */
export const BRANDS = `${SAVED}/OpenFilm Brands`;

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
export const isLiked = (path: string): boolean => under(path, LIKED);
export const isKeptAside = (path: string): boolean => under(path, LIKED) || under(path, BRANDS);

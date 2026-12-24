/**
 * Whether files that changed in the project's folder can change the picture, so the preview draws it again. A page
 * draws from what it loads (styles, code, pictures, data, fonts), and a clip plays its media file; what no page loads
 * (notes, scripts, logs, an agent's own working files) cannot change it, and redrawing the whole film for each of them
 * would make the preview reload over and over while an agent writes them.
 */

/** files no page loads: words to read, programs to run, settings of tools */
const NOT_PICTURE = /\.(md|markdown|txt|log|py|sh|bash|zsh|rb|go|rs|java|c|cc|cpp|h|hpp|swift|kt|toml|ya?ml|ini|cfg|env|lock|patch|diff|bak|tmp|swp)$/i;

/**
 * True when any of `paths` (in the project, with `/`) can change the picture: a page or anything a page may load, or a
 * media file a clip plays (`used`), made again in place. Other media under assets/ are loaded as they are used. No
 * paths (the watcher could not tell): true.
 */
export function changesPicture(paths: readonly string[] | undefined, used: ReadonlySet<string | undefined>): boolean {
  if (!paths) return true;
  return paths.some((path) => !COLOR.test(path) && path !== LOOKS && (path.startsWith('assets/') ? used.has(path)
    : isCoverPath(path) ? coverUsed(path, used) : !NOT_PICTURE.test(path)));
}

/** A path of the film's covers: the covers/ folder itself (made with the first one) or anything in it. */
export const isCoverPath = (path: string): boolean => path === 'covers' || path.startsWith('covers/');

/* The film's covers (covers/<name>/, each a film of its own the cover design writes) are no part of the film unless a
   clip plays one: drawn as the design opens, they had the film under it loaded again twice, flashing behind it (River,
   2026-12-09: "opening the cover flashes and refreshes a lot") */
const coverUsed = (path: string, used: ReadonlySet<string | undefined>): boolean => {
  const folder = path.split('/').slice(0, 2).join('/') + '/';
  return [...used].some((src) => src?.startsWith(path === 'covers' ? 'covers/' : folder));
};

/** color transform files (SPEC.md `--of-lut`): the clips they grade are drawn through them again, the rest as it is */
const COLOR = /\.(ctf|clf|cube)$/i;
/** The folder an editor keeps them in, made with a film's first color: what is in it comes with a path of its own. */
const LOOKS = 'looks';

/** The color files among `paths` that changed (`--of-lut`'s), for the picture to grade again without drawing it all again. */
export const colorFiles = (paths: readonly string[] | undefined): string[] => (paths ?? []).filter((p) => COLOR.test(p));

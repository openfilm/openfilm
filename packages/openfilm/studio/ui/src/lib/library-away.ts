/**
 * Whether what is pointed at at `path` lies on a disk that comes and goes: a card, a drive, a NAS. When it is not there
 * its disk is away; anything else that is not there was moved, renamed or thrown away.
 */
export const comesAndGoes = (path: string): boolean => /^(\/Volumes\/|\/media\/|\/run\/media\/|\/mnt\/|\\\\|[ABD-Z]:)/i.test(path);

/** The disk or the NAS such a place is on, by the name one knows it by (`T7` for `/Volumes/T7/Films`); '' for the computer's own. */
export const diskOf = (path: string): string => (/^\/Volumes\/([^/]+)/.exec(path) ?? /^\/(?:run\/)?media\/[^/]+\/([^/]+)/.exec(path) ?? /^\/mnt\/([^/]+)/.exec(path)
  ?? /^\\\\[^\\]+\\([^\\]+)/.exec(path) ?? /^([ABD-Z]:)/i.exec(path))?.[1] ?? '';

/** The folder something is in, as one knows it: its last two names, without the way there from the top of the disk. */
export function placeOf(path: string): string {
  const steps = path.replaceAll('\\', '/').replace(/^\/(Users|home)\/[^/]+\/|^[A-Za-z]:\/(Users\/[^/]+\/)?|^\/Volumes\/|^\//, '').split('/').slice(0, -1);
  return steps.slice(-2).join(' / ') || '/';
}

// @ts-check
/**
 * Whether a path a project names stays in it: {@link inside} and {@link readable}, the checks every file of a project
 * goes through (files.mjs, which gives them on; the plugin host, which gives them to plugins). Kept apart from
 * files.mjs, so the plugin host has them without what files.mjs brings (the plugins' hooks).
 */
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { outerProject } from '../../src/project-folder.mjs';
import { mediaReference, readableLink, referenceSource } from '../../src/media-links.mjs';
import { TOOL_DIR } from './projects.mjs';

export class FileError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * The absolute path of a project-relative one, refused when it leaves the folder or reaches into `.openfilm/`: as written,
 * and as it is on disk (a folder in a downloaded project can be a link to anywhere). `read`: a link in assets/ to a
 * place the person linked is followed too (it is read, never written).
 * @param {string} root @param {string} rel @param {{ read?: boolean }} [how]
 */
export function inside(root, rel, how = {}) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new FileError('which file?');
  const clean = normalize(rel.split('/').join(sep));
  const abs = join(root, clean);
  /* a compound clip's film names the files of the project it is in (`../../assets/a.mp4`): inside that one (parts.mjs) */
  const base = outerProject(root);
  const back = relative(base, abs);
  const parts = back.split(sep);
  const own = relative(root, abs).split(sep);
  /* on Windows a `:` in a name is a stream of it (`.openfilm::$INDEX_ALLOCATION` is the folder itself) */
  const streams = process.platform === 'win32' && parts.some((p) => p.includes(':'));
  if (!back || !own[0] || parts[0] === '..' || isToolDir(parts[0]) || (own[0] !== '..' && isToolDir(own[0])) || streams
    || /^[a-zA-Z]:/.test(clean) || clean.startsWith(sep)
    || !(onDiskInside(base, abs) || (how.read === true && readableLink(base, abs)))) {
    throw new FileError(`${rel} is not a path inside the project`);
  }
  if (mediaReference(base, abs) && !lstatSync(abs, { throwIfNoEntry: false })) {
    if (!how.read) throw new FileError('Linked media is read-only. Collect it into the project before editing it.');
    const source = referenceSource(base, abs);
    if (!source) throw new FileError(`${rel} is not available at its linked location`, 404);
    return source;
  }
  return abs;
}

/** {@link inside} to read: a linked file is followed to where it is kept. */
export const readable = (/** @type {string} */ root, /** @type {string} */ rel) => inside(root, rel, { read: true });

/**
 * Whether a name is Studio's own folder however it is spelt: case ignored (APFS, NTFS), the trailing dots and spaces
 * Windows drops, a stream of it, and its short 8.3 name on Windows (`FILM~1`).
 */
function isToolDir(/** @type {string | undefined} */ name) {
  let plain = String(name ?? '').split(':')[0].toLowerCase();
  /* Windows drops a name's trailing dots and spaces */
  while (plain.endsWith('.') || plain.endsWith(' ')) plain = plain.slice(0, -1);
  return plain === TOOL_DIR.toLowerCase() || (process.platform === 'win32' && /^openfi~\d+$/.test(plain));
}

/**
 * Whether `abs` is inside `root` on disk: the nearest part of it that exists, its links followed, is the project
 * folder or under it, and not in `.openfilm/`. A link that leads nowhere is not followed either (a write would go where
 * it points).
 */
function onDiskInside(/** @type {string} */ root, /** @type {string} */ abs) {
  let home;
  /* a folder not made yet has no links in it */
  try { home = realpathSync.native(root); } catch { return true; }
  let at = abs;
  for (;;) {
    let real;
    try { real = realpathSync.native(at); } catch {
      let there = null;
      try { there = lstatSync(at, { throwIfNoEntry: false }); } catch { /* a file on the way (ENOTDIR): not there */ }
      if (there) {
        /* made just now (an import beside this one makes its folder), or a link that leads nowhere: look once more */
        try { real = realpathSync.native(at); } catch { return false; }
      } else {
        const up = dirname(at);
        if (up === at) return false;
        at = up;
        continue;
      }
    }
    const back = relative(home, real);
    if (!back) return true;
    const first = back.split(sep)[0];
    return first !== '..' && !isAbsolute(back) && !isToolDir(first);
  }
}

/**
 * A host action may run outside the shell sandbox. Check path arguments declared by
 * its input schema against the same project and symlink rules as the editor.
 * @param {string} root @param {unknown} value @param {Record<string, any>} schema
 */
export function checkActionPaths(root, value, schema) {
  if (Array.isArray(value) && schema.items) {
    for (const item of value) checkActionPaths(root, item, schema.items);
  } else if (value && typeof value === 'object' && schema.properties) {
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(schema.properties, key)) checkActionPaths(root, item, schema.properties[key]);
    }
  } else if (typeof value === 'string' && (schema.format === 'project-file' || schema.format === 'project-output')) {
    // Plugins may expand a home-relative name after validation.
    if (value.startsWith('~')) throw new FileError('Use a path inside the current project.', 403);
    const rel = isAbsolute(value) ? relative(root, value) : value;
    if (rel && normalize(rel) !== '.') inside(root, rel, { read: schema.format === 'project-file' });
  }
}

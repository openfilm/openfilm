// @ts-check
/** Build a portable view of an edit. Only text reached by the dependency walker is rewritten.
 * File names are resolved against the project's own inventory, never by searching the user's disk. */
import { realpath, stat, readFile, mkdir, writeFile, utimes } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { outerProject } from 'openfilm/kernel/project-folder';
import { mediaReferences, readableLink, referenceSource } from 'openfilm/kernel/media-links';
import { cloneFile, eachLimited } from 'openfilm/kernel/server/clone';
import { inProject } from 'openfilm/kernel/server/files';
import { HttpError } from 'openfilm/kernel/server/http';
import { filmClosure } from './closure.mjs';
import { projectFiles } from './exports.mjs';

/** @typedef {{ name: string, file: string, size: number }} Source */
const key = (/** @type {string} */ path) => path.normalize('NFC').toLowerCase();
const visible = (/** @type {string} */ path) => path && !path.includes('\\') && !path.split('/').some((p) => !p || p.startsWith('.') || p.includes(':') || p === 'node_modules');
const within = (/** @type {string} */ root, /** @type {string} */ path) => {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel.split(sep)[0] !== '..';
};
const changed = (/** @type {string} */ name) => new HttpError(409, 'The project changed while making its copy.', { code: 'project-changed', item: name });
const stamp = (/** @type {import('node:fs').Stats} */ s) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
const asset = /\.(?:html?|m?js|cjs|json|css|svg|png|avif|webp|jpe?g|gif|bmp|woff2?|ttf|otf|wav|mp3|m4a|flac|ogg|opus|aac|mp4|mov|m4v|webm|mkv|vtt|srt|glb|gltf|wasm|bin|csv|exr|hdr|cube|ctf|clf)$/i;

/**
 * A file:// address in a film as a path. One written on a Mac names no disk, which Windows refuses to read as a path of
 * its own: there it is the path as it was written, and the file is looked for by its name in the project.
 * @param {string} address @param {boolean} [windows]
 */
export function fileAddress(address, windows = process.platform === 'win32') {
  const { host, pathname } = new URL(address);
  if (windows && !host && !/^\/[a-z]:/i.test(pathname) && !/%(?:2f|5c)/i.test(pathname)) return decodeURIComponent(pathname);
  return fileURLToPath(address, { windows });
}

/* A style attribute whole, for the files its url(…)s name: taken as one quoted string they were passed over, and the
   colour files of a graded clip stayed behind. Its quotes may be written as entities, and a quoted name may hold parens. */
const styleAttribute = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const styleUrl = /\burl\(\s*(?:(&quot;|&#34;|&apos;|&#39;|["'])(.*?)\1|([^\s"')]+))/gi;

/** @param {string} root @param {string[]} loaded */
export async function publicationPlan(root, loaded = []) {
  const outer = outerProject(root);
  const boundary = await realpath(outer);
  const all = new Map((await projectFiles(root, [])).map((item) => [item.name, item]));
  /** @type {Map<string,string|null>} */ const aliases = new Map(), names = new Map();
  /** @type {Map<string,string>} */ const rewritten = new Map(), stamps = new Map(), originals = new Map();
  for (const { name, file } of all.values()) {
    if (!visible(name)) continue;
    for (const [index, path] of /** @type {const} */ ([[aliases, key(name)], [names, key(posix.basename(name))]])) {
      index.set(path, index.has(path) ? null : name);
    }
    originals.set(resolve(file), name);
  }
  // A video imported under the folder's own name must not be overwritten by the render.
  // Move the clip and its subtitles inside the copy only.
  /** @type {Map<string,string>} */ const moved = new Map();
  const moveClip = (/** @type {string} */ name) => {
    const item = all.get(name);
    if (!item || name.includes('/') || !/\.(?:mov|mp4|webm|m4v)$/i.test(name) || key(posix.parse(name).name) !== key(basename(root))) return name;
    const stem = name.slice(0, name.lastIndexOf('.'));
    const group = [...all.keys()].filter((n) => n === name || n.startsWith(stem + '.') && /^(?:\.[\w-]+)?\.(?:vtt|srt)$/i.test(n.slice(stem.length)));
    let dir = 'assets/source';
    for (let i = 2; group.some((n) => aliases.has(key(dir + '/' + n))); i++) dir = 'assets/source-' + i;
    for (const old of group) {
      const file = all.get(old);
      if (!file) continue;
      const path = dir + '/' + old;
      moved.set(old, path);
      all.delete(old);
      all.set(path, { ...file, name: path });
      originals.set(resolve(file.file), path);
      aliases.set(key(old), path);
    }
    return dir + '/' + name;
  };
  const references = mediaReferences(root);
  // A directory linked in Studio can have thousands of clips. Resolve just the named entries,
  // including ones discovered at runtime, without walking the external folder.
  const linked = async (/** @type {string} */ name) => {
    if (!visible(name) || !asset.test(name) || all.has(name)) return;
    const local = join(root, name);
    const file = referenceSource(root, local) ?? (name.startsWith('assets/') && readableLink(root, local) ? local : null);
    if (!file) return;
    const info = await stat(file).catch(() => null);
    if (info?.isFile()) {
      all.set(name, { name, file, size: info.size });
      originals.set(resolve(file), name);
    }
  };
  for (const path of loaded) if (!all.has(path)) await linked(path);
  // A shared timeline packages ../../assets/… as linked/assets/… . Keep the original project
  // path to resolve dependencies and recheck the actual link when copying, including metadata links.
  /** @type {Map<string, string>} */ const outerFiles = new Map();
  // Only a timeline's own enclosing project and media linked by the user are in scope.
  const source = async (/** @type {Source} */ item) => {
    const path = await realpath(item.file);
    const target = relative(boundary, path).split(sep);
    if (!item.name.startsWith('.openfilm/') && within(boundary, path) && target.some((p) => p.startsWith('.') || p === 'node_modules'))
      throw new HttpError(422, 'Private files do not belong in a published film.', { code: 'remix-outside', item: item.name });
    if (!within(boundary, path)) {
      const original = outerFiles.get(item.name);
      const owner = original ? outer : root;
      const local = original ?? join(root, item.name);
      const linkedFile = resolve(item.file) === resolve(local) && readableLink(owner, local);
      if (!linkedFile && referenceSource(owner, local) !== path)
        throw new HttpError(422, 'Link this media in the project before sharing.', { code: 'remix-outside', item: item.name });
    }
    const info = await stat(path);
    const before = stamps.get(item.name);
    if (!info.isFile() || info.size !== item.size || (before && stamp(info) !== before)) throw changed(item.name);
    stamps.set(item.name, stamp(info));
    return { path, info };
  };
  const find = async (/** @type {string} */ raw, /** @type {string} */ from) => {
    if (!raw || raw.length > 1200 || /^(?:[a-z][\w+.-]+:(?!\/\/)|\/\/|#|https?:)/i.test(raw) || /[\r\n`$<>]/.test(raw)) return null;
    // A timeline clip names a literal file, even when an imported take contains braces.
    // Keep leaving template expressions in page scripts alone.
    if (/[{}]/.test(raw) && from !== 'film.html') return null;
    const [, path, tail] = /^([^?#]*)(.*)$/.exec(raw) ?? [];
    if (!asset.test(path)) return null;
    let decoded;
    try { decoded = /^file:/i.test(path) ? fileAddress(path) : decodeURIComponent(path.replaceAll('&amp;', '&')); } catch { return null; }
    decoded = decoded.replace(/\\+/g, '/');
    const base = dirname(outerFiles.get(from) ?? all.get(from)?.file ?? join(root, from));
    const absolute = resolve(base, decoded);
    let local = relative(root, absolute).split(sep).join('/');
    if (decoded.startsWith('/') && !within(outer, absolute)) local = decoded.slice(1);
    if (!all.has(local) && visible(local)) await linked(local);
    if (!originals.has(absolute) && !within(outer, absolute)) {
      for (const ref of references) {
        if (!ref.directory || !within(ref.to, absolute)) continue;
        await linked(posix.join(ref.name, relative(ref.to, absolute).split(sep).join('/')));
      }
    }
    let match = originals.get(absolute) ?? (visible(local) ? all.has(local) ? local : aliases.get(key(local)) : null);
    if (!match && outer !== resolve(root) && within(outer, absolute) && !within(root, absolute)) {
      const rel = relative(outer, absolute).split(sep).join('/');
      const target = 'linked/' + rel;
      if (visible(rel) && !all.has(target) && !aliases.has(key(target))) {
        const file = inProject(outer, rel);
        const info = file ? await stat(file).catch(() => null) : null;
        if (file && info?.isFile()) {
          all.set(target, { name: target, file, size: info.size });
          outerFiles.set(target, absolute);
          originals.set(absolute, target);
          match = target;
        }
      }
    }
    // Avoid substituting some other take when more than one file has this name.
    if (!match && (visible(local) || decoded.includes('/')) && !decoded.split('/').some((p) => /^\.[^.]/.test(p))) match = names.get(key(posix.basename(decoded)));
    if (!match || !visible(match)) return null;
    match = moveClip(moved.get(match) ?? match);
    const rel = posix.relative(posix.dirname(from), match);
    if ((decoded === rel || decoded === './' + rel) && !path.includes('\\')) return null;
    const portable = rel.split('/').map(encodeURIComponent).join('/').replaceAll("'", '%27');
    const module = /\.[cm]?js$/i.test(rel);
    return ((path.startsWith('./') || module) && !rel.startsWith('../') ? './' : '') + portable + tail;
  };
  const text = async (/** @type {string} */ name) => {
    const item = all.get(name);
    if (!item) return null;
    if (rewritten.has(name)) return rewritten.get(name) ?? null;
    const original = await readFile((await source(item)).path, 'utf8');
    const responsive = /\b(?:srcset|imagesrcset)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    let adjusted = '', at = 0;
    if (/\.html?$/i.test(name)) for (const group of original.matchAll(responsive)) {
      const list = group[1] ?? group[2];
      if (/data:/i.test(list)) continue;
      for (const token of list.matchAll(/(?:^|,)\s*([^\s,]+)/g)) {
        const url = await find(token[1], name);
        if (!url) continue;
        const start = group.index + group[0].indexOf(list) + token.index + token[0].lastIndexOf(token[1]);
        adjusted += original.slice(at, start) + url;
        at = start + token[1].length;
      }
    }
    let content = at ? adjusted + original.slice(at) : original;
    const page = /\.html?$/i.test(name);
    if (page) {
      let styled = '', from = 0;
      for (const attribute of content.matchAll(styleAttribute)) {
        const style = attribute[1] ?? attribute[2], open = attribute.index + attribute[0].length - 1 - style.length;
        for (const m of style.matchAll(styleUrl)) {
          const raw = m[2] ?? m[3], url = await find(raw, name);
          if (!url) continue;
          const start = open + m.index + m[0].lastIndexOf(raw);
          styled += content.slice(from, start) + url.replaceAll('(', '%28').replaceAll(')', '%29');
          from = start + raw.length;
        }
      }
      content = styled + content.slice(from);
    }
    // Limit rewrites to URL-bearing attributes, CSS URLs and file literals in scripts/data.
    const literal = /(?:\b(?:src|href|poster|data-src)\s*=\s*|\burl\(\s*|@import\s+)(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"')>]+))|(["'`])([^"'`\r\n]{1,1200})\4/gi;
    let out = '', pos = 0;
    // A page's style attributes are done: passed over whole, or their closing quote is read as opening a string.
    const strings = page ? new RegExp(literal.source + /|\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/.source, 'gi') : literal;
    for (const m of content.matchAll(strings)) {
      const raw = m[1] ?? m[2] ?? m[3] ?? m[5];
      if (m[5] && !/\.(?:[cm]?js|json)$/i.test(name) && !/^(?:file:|[a-z]:[\\/]|\.{0,2}\/)/i.test(raw) &&
        !/(?:\b(?:fetch|import|URL|Worker|FontFace)\s*\(|\b(?:src|href|from)\s*=?\s*)\s*$/i.test(content.slice(Math.max(0, m.index - 48), m.index))) continue;
      const replacement = await find(raw, name);
      if (!replacement || replacement === raw) continue;
      const start = m.index + m[0].lastIndexOf(raw);
      out += content.slice(pos, start) + replacement;
      pos = start + raw.length;
    }
    if (!pos && content === original) return original;
    out += content.slice(pos);
    rewritten.set(name, out);
    return out;
  };
  const view = {
    text,
    async size(/** @type {string} */ name) { return all.get(name)?.size ?? null; },
    async list(/** @type {string} */ dir) {
      const prefix = !dir || dir === '.' ? '' : dir + '/';
      return [...all.keys()].filter((n) => n.startsWith(prefix) && !n.slice(prefix.length).includes('/') && visible(n)).map((n) => n.slice(prefix.length));
    },
  };
  const observed = loaded.map((path) => all.has(path) ? path : aliases.get(key(path)) ?? path);
  const played = await filmClosure(view, observed.filter((n) => all.has(n) && visible(n)), { includeSiblings: false });
  const copy = async (/** @type {string} */ dest, /** @type {Source[]} */ files, /** @type {AbortSignal} */ signal) => {
    await eachLimited(files, 6, async (item) => {
      signal.throwIfAborted();
      const to = join(dest, item.name);
      if (!within(dest, to)) throw changed(item.name);
      const { path, info } = await source(item);
      await mkdir(dirname(to), { recursive: true });
      const replacement = rewritten.get(item.name);
      if (replacement != null) await writeFile(to, replacement);
      else await cloneFile(path, to, { size: info.size });
      await utimes(to, info.atime, info.mtime);
    });
    await eachLimited(files, 12, async (item) => { await source(item); });
  };
  return { all, played, observed: observed.map((n) => moved.get(n) ?? n), rewritten, copy };
}

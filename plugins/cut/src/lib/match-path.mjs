import { chainOf, declarations, elementsOf } from 'openfilm/color';

/** The timeline carries the exact clip id and URL together. A duplicate inherits the picture, never the writer.
 * @param {{id:string, style?:string | null}} clip @param {'shot' | 'match'} role */
export function recorded(clip, role, inherited = false) {
  const value = declarations(clip.style ?? '').findLast(([key]) => key === `--of-${role}-file`)?.[1];
  const [id, url] = value?.split(' ') ?? [];
  if (!url || (!inherited && id !== encodeURIComponent(clip.id))) return;
  return chainOf(clip.style).find(p => encodeURIComponent(p) === url && p.startsWith(`looks/${role}-`));
}

/** A copied fixed match is still visible and can be replaced or cleared without adopting its source.
 * @param {{id:string, style?:string | null}} clip
 * @param {(path:string) => string | null | undefined} [read] */
export function fixedLayers(clip, read) {
  const path = recorded(clip, 'match', true);
  if (path) return [path];
  const chain = chainOf(clip.style), legacy = matchLayersFor(clip.id, chain);
  if (legacy.length || !read) return legacy;
  // Old splits kept the parent's URL without an owner record. Only the saved
  // reference operation distinguishes these from ordinary shared layers.
  return chain.filter(p => {
    const text = p.startsWith('looks/match-') && read(p);
    return text && elementsOf(text).some(op => op.name === 'match-cdl' && text.slice(op.from, op.to).includes('<Description>OpenFilm match v1 '));
  });
}

/** Keep simple names readable. A hyphen can stand for many different legacy IDs, so encode it too.
 * The reserved x- prefix is never emitted literally from an ID, even on case-insensitive volumes.
 * @param {string} id */
export function matchLayerPathFor(id) {
  const key = /^[a-z0-9_]+$/.test(id) ? id : 'x-' + Array.from(new TextEncoder().encode(id), (b) => b.toString(16).padStart(2, '0')).join('');
  return `looks/match-${key}.ctf`;
}

/** Only references on this chain count. Prefer the new layer if both generations are present.
 * @param {string} id @param {readonly string[]} chain */
export function matchLayersFor(id, chain) {
  const path = matchLayerPathFor(id);
  const legacy = 'looks/match-' + id.replace(/[\\/:*?"<>|#%\s]+/g, '-') + '.ctf';
  const stem = path.slice(0, -4);
  const layers = chain.filter((p) => p.startsWith(stem) && /^(?:\.\d+)?\.ctf$/.test(p.slice(stem.length)));
  if (legacy !== path && chain.includes(legacy)) layers.push(legacy);
  return layers;
}

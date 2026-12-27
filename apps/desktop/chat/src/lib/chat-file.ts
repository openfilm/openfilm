/** Decode Markdown once. Only the main process decides whether this file really belongs to the project. */
export function projectPath(href: string, root: string): string | null {
  let path: string;
  try { path = decodeURIComponent(href.split(/[?#]/, 1)[0]!).replace(/\\/g, '/'); }
  catch { return null; }
  if (!root || !path || /[\u0000-\u001f\u007f]/.test(path) || path.startsWith('//')) return null;
  if (/^(?:\/|[A-Za-z]:\/)/.test(path)) {
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    if (!path.startsWith(base)) return null;
    path = path.slice(base.length);
  }
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.pop()) return null;
    } else if (part.startsWith('.') || part.includes(':')) return null;
    else parts.push(part);
  }
  return parts.join('/') || null;
}

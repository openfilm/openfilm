/** The timeline reports URL pathnames. The listing names files from the film's folder, including a part's shared assets. */
export function soundVersions(folder: string, mtimeOf: ReadonlyMap<string, number>, assets = 'assets') {
  const own = folder && new URL(folder).pathname;
  const shared = folder && assets.startsWith('../') && new URL(`${assets}/`, folder).pathname;
  return (src: string) => {
    if (!src.startsWith('/')) return mtimeOf.get(src);
    try {
      if (own && src.startsWith(own)) return mtimeOf.get(decodeURIComponent(src.slice(own.length)));
      if (shared && src.startsWith(shared)) return mtimeOf.get(`${assets}/${decodeURIComponent(src.slice(shared.length))}`);
    } catch { /* malformed URL escape: no known version */ }
    return undefined;
  };
}

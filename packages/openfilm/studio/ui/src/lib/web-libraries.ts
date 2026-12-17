/**
 * What a film loads from other sites, said in the person's words (plugins/film/server/web-libraries.mjs names them):
 * `three.js 0.184.0 from cdn.jsdelivr.net`, a site with nothing more to say of it as its files. Publish says it to the
 * person sharing the film, and the film's page to whoever makes it their own, so they know what the network is for.
 */
/** A library or a site a film loads from elsewhere (plugins/film/server/web-libraries.mjs): three.js 0.184.0 from cdn.jsdelivr.net. */
export interface WebLibrary { host: string; name?: string; version?: string }

/** Each of `libraries` in words, as a list in `language` (`a, b and c`). `lib`: `{name} from {host}`; `site`: `files from {host}`. */
export function librariesSaid(libraries: readonly WebLibrary[], { lib, site }: { lib: string; site: string }, language: string): string {
  const each = libraries.map((l) => (l.name
    ? lib.replace('{name}', () => (l.version ? `${l.name} ${l.version}` : l.name ?? '')).replace('{host}', () => l.host)
    : site.replace('{host}', () => l.host)));
  try {
    return new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(each);
  } catch {
    return each.join(', ');
  }
}


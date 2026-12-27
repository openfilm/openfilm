/**
 * The workbenches of OpenFilm's own plugins, built with the editor so that they share its modules, each an entry of
 * its own. Both pages that hold the editor build them: Studio's own (vite.config.ts) and the desktop app's window
 * (apps/desktop/shell/vite.config.ts). A plugin's `browser` module (plugins/<id>/ui.js) names one as
 * `openfilm/workbench/<name>`, which the page's import map turns into the file it was built into. Which there are is
 * read from the plugins themselves: one is added with its plugin's folder and its source, nothing else.
 */
import type { HtmlTagDescriptor, Plugin } from 'vite';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** OpenFilm's own plugins, each a folder (src/plugins.mjs), and the sources of the workbenches they bring: in the
    plugin's own folder (`plugins/<name>/src/index.tsx`), importing Studio by its public modules alone. */
const PLUGINS = at('../../../../plugins/');
const sourceOf = (name: string): string | null => [join(PLUGINS, name, 'src', 'index.tsx')].find((path) => existsSync(path)) ?? null;

/**
 * The page's own copy of a package, as an entry: `openfilm-page-copy:react` is a module that exports what `react`
 * exports, each by its name. It is written out name by name, as React's modules are CommonJS, whose names a module
 * that only says `export * from 'react'` would not carry.
 */
const PAGE_COPY = 'openfilm-page-copy:';
const pageCopy = (name: string): string => {
  const names = Object.keys(createRequire(import.meta.url)(name) as object).filter((key) => /^[A-Za-z_$][\w$]*$/.test(key) && key !== 'default');
  return `export { default } from '${name}';\nexport { ${names.join(', ')} } from '${name}';\n`;
};

/** What a plugin's `browser` module names of the page's own: `from 'openfilm/workbench/<name>'`. */
const NAMED = /\bfrom\s*['"]openfilm\/workbench\/([a-z][a-z0-9-]{0,31})['"]/;

const readJson = (path: string): Record<string, unknown> | null => {
  try { const v: unknown = JSON.parse(readFileSync(path, 'utf8')); return v && typeof v === 'object' ? v as Record<string, unknown> : null; } catch { return null; }
};
/** What OpenFilm reads of a plugin's manifest: its plugin.json's `extensions["dev.openfilm"]` (src/plugin-manifest.mjs). */
const openfilmOf = (folder: string): Record<string, unknown> | null => {
  const extensions = readJson(join(folder, 'plugin.json'))?.extensions as Record<string, unknown> | undefined;
  const ours = extensions?.['dev.openfilm'];
  return ours && typeof ours === 'object' && !Array.isArray(ours) ? ours as Record<string, unknown> : null;
};

/**
 * Name → its source, and whether it is put in the page with it (`withPage`) or loaded later. A plugin whose `browser`
 * module names `openfilm/workbench/<name>` brings it, built from `plugins/<name>/src/index.tsx`; several may name one
 * (a view of Cut names Cut's). In the plugins' order (plugin.json's `order`, then the folder's name), as Studio lists
 * them. `withPage`: the one the page has as it opens (a workbench whose manifest says `start`, or a view of one: its
 * `view`, lib/work-modes) is put in the page with it; any other (one kept in a box of its own, warmed once the page is
 * drawn or when first shown; one that takes the panes' place) is loaded when it is wanted.
 */
function workbenches(): Map<string, { src: string; withPage: boolean }> {
  /* each plugin's workbench and where the page has it, to know which is put in the page with it */
  const placed = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    const manifest = openfilmOf(join(PLUGINS, e.name));
    return manifest?.soon !== true && typeof manifest?.workbench === 'string'
      ? [{ workbench: manifest.workbench, start: manifest.start === true, view: typeof manifest.view === 'string' ? manifest.view : null }] : [];
  });
  const withPage = (workbench: string) => {
    const head = placed.find((p) => p.workbench === workbench)?.view ?? workbench;
    return placed.some((p) => p.workbench === head && p.start);
  };
  const named = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    const manifest = openfilmOf(join(PLUGINS, e.name));
    if (manifest?.soon === true) return [];
    const browser = readJson(join(PLUGINS, e.name, 'package.json'))?.browser;
    if (typeof browser !== 'string') return [];
    let module: string;
    try { module = readFileSync(join(PLUGINS, e.name, browser), 'utf8'); } catch { return []; }
    const name = NAMED.exec(module)?.[1];
    if (!name) return [];
    const order = typeof manifest?.order === 'number' && Number.isFinite(manifest.order) ? manifest.order : 1000;
    const amongPanels = typeof manifest?.workbench === 'string' && withPage(manifest.workbench);
    return [{ id: e.name, browser, name, order, amongPanels }];
  }).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const out = new Map<string, { src: string; withPage: boolean }>();
  for (const { id, browser, name, amongPanels } of named) {
    const src = sourceOf(name);
    if (!src) throw new Error(`plugins/${id}/${browser} names openfilm/workbench/${name}, which has no source: plugins/${name}/src/index.tsx`);
    out.set(name, { src, withPage: (out.get(name)?.withPage ?? false) || amongPanels });
  }
  return out;
}

/**
 * The libraries' page sides, as shared modules: a plugin whose manifest says `library` and whose package exports a
 * `./page` (its page side, as npm names a package's part) is named so in the page (`@openfilm/film/page`), built from
 * what that export says for a browser. Read from the plugins themselves, as the workbenches are; Node and TypeScript
 * read the same name from the package.
 */
function libraries(): Record<string, [string, string]> {
  return Object.fromEntries(readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    if (openfilmOf(join(PLUGINS, e.name))?.library !== true) return [];
    const pkg = readJson(join(PLUGINS, e.name, 'package.json'));
    const page = (pkg?.exports as Record<string, unknown> | undefined)?.['./page'];
    const browser = typeof page === 'string' ? page : (page as Record<string, unknown> | undefined)?.browser;
    return typeof pkg?.name === 'string' && typeof browser === 'string' ? [[`${pkg.name}/page`, [`library-${e.name}`, join(PLUGINS, e.name, browser)]]] : [];
  }));
}

/**
 * The modules the page names for any plugin's element (plugins/README.md), each an entry of its own:
 * Studio's public interface (`openfilm/studio`, and its React layer), and the page's own React, so an element drawn
 * with React draws with the same one. Name in the import map → [the entry's name, its source].
 */
const SHARED: Record<string, [string, string]> = {
  'openfilm/studio': ['studio', at('./src/studio/index.ts')],
  'openfilm/studio/react': ['studio-react', at('./src/studio/react.ts')],
  /* Studio's own controls for an element drawn with React (Tooltip…) */
  'openfilm/studio/ui': ['studio-ui', at('./src/studio/ui.ts')],
  /* the editor's services a library's page side builds on (what it takes of the editor at run time) */
  'openfilm/studio/base': ['studio-base', at('./src/studio/base.ts')],
  /* each library's page side (a plugin whose manifest says `library`): `<its package>/page`, for the plugins that
     build on it (the film library's, `@openfilm/film/page`, for a workbench that plays or changes a film) */
  ...libraries(),
  /* what making media with a model is asked (lib/make): Node loads the same module by this name (the package's ./make) */
  'openfilm/make': ['make', at('./src/lib/make.ts')],
  /* how a film's pictures are graded (src/color): Cut's adjustments, a grading plugin's, a worker, Node alike */
  'openfilm/color': ['color', at('../../src/color/index.mjs')],
  ...Object.fromEntries(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'].map((name) => [name, [`shared-${name.replace('/', '-')}`, `${PAGE_COPY}${name}`]])),
};

/** A workbench's public module as another workbench built with it names it (`openfilm/workbench/cut`): its own entry. */
const workbenchSource = (id: string): string | null => {
  /* asked of every module of the build: the plugins are read for a workbench's name alone */
  const name = /^openfilm\/workbench\/([a-z][a-z0-9-]{0,31})$/.exec(id)?.[1];
  return name ? workbenches().get(name)?.src ?? null : null;
};

/** The build's entries for them, beside the page's own: `workbench-<name>` → its source, and the shared modules. */
export const workbenchInputs = (): Record<string, string> => ({
  ...Object.fromEntries([...workbenches()].map(([name, { src }]) => [`workbench-${name}`, src])),
  ...Object.fromEntries(Object.values(SHARED)),
});

/**
 * The page's import map: `openfilm/workbench/<name>` → the file that entry was built into, and so for each shared
 * module (`openfilm/studio`, `react`…). It is how a module outside the editor's own files (a plugin's, loaded into the
 * page) names what was built with it. The build keeps each
 * entry's exports (`preserveEntrySignatures: 'exports-only'`): it is imported by name, from outside the build.
 */
export function workbenchImportMap(): Plugin {
  return {
    name: 'openfilm-import-map',
    /* before Vite's own resolving: the `openfilm` package exports `./studio` too (Studio's server, for the desktop app),
       which is not what a page module means by `openfilm/studio` */
    enforce: 'pre',
    /* a workbench in its plugin's folder imports Studio by the names the import map has (`openfilm/studio`…): built
       with the page, each is the shared entry itself, so the page and the workbench share one */
    resolveId: (id) => (id.startsWith(PAGE_COPY) ? `\0${id}` : SHARED[id] && !SHARED[id][1].startsWith(PAGE_COPY) ? SHARED[id][1] : workbenchSource(id)),
    load: (id) => (id.startsWith(`\0${PAGE_COPY}`) ? pageCopy(id.slice(PAGE_COPY.length + 1)) : null),
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle ?? {};
        const imports: Record<string, string> = {};
        const tags: HtmlTagDescriptor[] = [];
        /* the styles a chunk needs: those of the chunks it imports, then its own */
        const stylesOf = (fileName: string, seen: Set<string>): string[] => {
          const chunk = bundle[fileName];
          if (chunk?.type !== 'chunk' || seen.has(fileName)) return [];
          seen.add(fileName);
          return [...chunk.imports.flatMap((dep) => stylesOf(dep, seen)), ...((chunk as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata?.importedCss ?? [])];
        };
        const linked = new Set<string>();
        for (const [name, { withPage }] of workbenches()) {
          const chunk = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry && c.name === `workbench-${name}`);
          if (chunk?.type !== 'chunk') continue;
          imports[`openfilm/workbench/${name}`] = `/${chunk.fileName}`;
          /* a workbench is loaded by its name, not by the editor's own modules: its styles (and those of what it
             imports that the page has not linked) are the page's from the start, after the editor's, as when they
             were part of it. Only project pages need to preload an editor. Home, Chat's home and the list of
             projects share the same HTML and must not download an unused editor. */
          for (const css of stylesOf(chunk.fileName, new Set())) {
            if (linked.has(css) || html.includes(`/${css}"`)) continue;
            linked.add(css);
            tags.push({ tag: 'link', attrs: { rel: 'stylesheet', crossorigin: true, href: `/${css}` }, injectTo: 'head' });
          }
          if (withPage) tags.push({
            tag: 'script', attrs: { 'data-workbench': `/${chunk.fileName}` }, injectTo: 'head',
            children: `if (location.pathname.startsWith('/projects/')) {
              const link = document.createElement('link');
              link.rel = 'modulepreload';
              link.crossOrigin = '';
              link.href = document.currentScript.dataset.workbench;
              document.head.append(link);
            }`,
          });
        }
        for (const [named, [entry]] of Object.entries(SHARED)) {
          const chunk = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry && c.name === entry);
          if (chunk?.type === 'chunk') imports[named] = `/${chunk.fileName}`;
        }
        /* before any module of the page: a map read after one has loaded is not used */
        return [{ tag: 'script', attrs: { type: 'importmap' }, children: JSON.stringify({ imports }), injectTo: 'head-prepend' }, ...tags];
      },
    },
  };
}

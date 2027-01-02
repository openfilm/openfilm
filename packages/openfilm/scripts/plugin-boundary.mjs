#!/usr/bin/env node
// @ts-check
/**
 * `node scripts/plugin-boundary.mjs [--json]`: where the line between the kernel and the plugins runs, read from the
 * imports alone (nothing is run). The plugins are packages of their own (plugins/<id>/), the kernel knows none of them
 * (internal/plugin-system.md §12); this says so, and the import-boundary test holds to it.
 *
 * The page (studio/ui/src): each workbench's entry (`src/plugins/<name>/index.tsx` or `plugins/<name>/src/index.tsx`,
 * built as `openfilm/workbench/<name>`) and what it reaches; the shell's own (`src/main.tsx`) and what it reaches, and the
 * public modules (`public`: what the page's import map names for any plugin, workbenches.ts SHARED) with all they are
 * made of. A page file only workbenches reach goes with them when they move (`own`, by workbench, or `shared` by
 * several); one the shell reaches too is the kernel's, and one a workbench imports of it is a door it walks through that
 * must become public (`openfilm/studio`, `@openfilm/film/page`) or move. Code Node runs too (src/, studio/server/) is never a
 * workbench's own, wherever it is reached from: a workbench importing it by path walks through a door as well.
 *
 * The rest (src/, studio/server/, studio/*.mjs, bin/): the kernel's files that know the film, those reaching a
 * plugin's files by path (the film's reading and writing are the film library's, plugins/film/: its lib/ and server/),
 * importing a plugin's package (`@openfilm/<id>`, `@openfilm/film/page`) or naming a plugin's file, folder or routes in
 * their code ('film.html'); the kernel's files naming a workbench by its id; and the kernel's tests reaching a plugin
 * (each is that plugin's, plugins/<id>/test, or the product's, e2e/). And the plugins' own folders (`plugins/<id>/`):
 * the kernel's files they import by path, and another plugin's.
 *
 * An import is read as the bundler and Node read it: a query (`?raw`, `?url`) names the same file. A file named by its
 * place beside the code (`new URL('../x', import.meta.url)`: a worker, a file or folder it reads or runs) is reached
 * by path as well, as a door or a plugin's import.
 *
 * plugin-boundary.test.mjs holds the code to it: every set the kernel and the plugins could cross the line by is empty.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(PKG, 'studio', 'ui', 'src');
/* the plugins that come with OpenFilm: the repository's top-level folder, beside this package (src/plugins-dir.mjs) */
const PLUGINS = resolve(PKG, '..', '..', 'plugins');
const rel = (/** @type {string} */ p) => (p === PLUGINS || p.startsWith(PLUGINS + sep) ? `plugins/${relative(PLUGINS, p)}` : relative(PKG, p)).split(sep).join('/');

/** Every source file under `dir` (no tests, no built files). */
function sources(/** @type {string} */ dir, /** @type {RegExp} */ ext, withTests = false) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      /* a test's own data (`*.fixture.ts`) is a test's */
      else if (ext.test(e.name) && (withTests || !/\.(?:test|fixture)\.[cm]?[jt]sx?$/.test(e.name))) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

const URL_PLACE = /new\s+URL\(\s*['"](\.{1,2}\/[^'"]*)['"]\s*,\s*import\.meta\.url\s*\)/g;
const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
/** What a file imports, as written: its code's, not its comments' (a JSDoc type's `import()` is no dependency). */
const importsOf = (/** @type {string} */ file) => [...code(file).matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? m[3]);
/** A file's code, its block comments taken out. */
const code = (/** @type {string} */ file) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The files and folders a file names by their place beside it (`new URL('./x', import.meta.url)`), where they are. */
const placesOf = (/** @type {string} */ file) => [...code(file).matchAll(URL_PLACE)]
  .map((m) => resolve(dirname(file), m[1].replace(/[?#].*$/, ''))).filter((p) => existsSync(p));
/** What a file reaches by path: what it imports and the places it names. */
const pathsOf = (/** @type {string} */ file) => [...importsOf(file).map((spec) => resolveImport(file, spec)), ...placesOf(file)];

/** The file an import names, from `from`; null for a package (react, lucide-react…) or what is not there. */
function resolveImport(/** @type {string} */ from, /** @type {string} */ spec) {
  spec = spec.replace(/\?.*$/, '');
  let base;
  if (spec.startsWith('@/')) base = join(UI, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  const tries = [base, ...['.ts', '.tsx', '.mjs', '.js', '.d.ts'].map((x) => base + x), ...['index.ts', 'index.tsx', 'index.mjs'].map((x) => join(base, x))];
  return tries.find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
}

/** Every file `entries` reach through relative and `@/` imports. */
function reach(/** @type {string | string[]} */ entries, /** @type {(file: string) => boolean} */ stop = () => false) {
  const seen = new Set([entries].flat());
  const todo = [...seen];
  while (todo.length) {
    const file = /** @type {string} */ (todo.pop());
    for (const spec of importsOf(file)) {
      const to = resolveImport(file, spec);
      if (!to || seen.has(to) || stop(to)) continue;
      seen.add(to);
      todo.push(to);
    }
  }
  return seen;
}

const lines = (/** @type {Iterable<string>} */ files) => [...files].reduce((n, f) => n + readFileSync(f, 'utf8').split('\n').length, 0);

/* ── the page ─────────────────────────────────────────────────────────────── */

/* the workbenches: each in its plugin's folder (`plugins/<name>/src/index.tsx`, studio/ui/workbenches.ts); one still in
   the editor's (`studio/ui/src/plugins/<name>/`) is read too, should one come back there */
const moved = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(PLUGINS, e.name, 'src', 'index.tsx'))).map((e) => e.name);
const workbenches = [...new Set([...moved, ...(existsSync(join(UI, 'plugins')) ? readdirSync(join(UI, 'plugins'), { withFileTypes: true }) : []).filter((e) => e.isDirectory()).map((e) => e.name)])].sort();
/* a workbench's entry: its index, or, one without (the color workbench, drawn from its plugin's own element), its files */
const entriesOf = (/** @type {string} */ name) => {
  if (moved.includes(name)) return [join(PLUGINS, name, 'src', 'index.tsx')];
  const index = resolveImport(join(UI, 'plugins', name, 'x'), './index');
  return index ? [index] : sources(join(UI, 'plugins', name), /\.tsx?$/);
};
const ENTRIES = new Map(workbenches.map((name) => [name, entriesOf(name)]));
const isEntry = (/** @type {string} */ file) => [...ENTRIES.values()].some((list) => list.includes(file));
/* the public modules a plugin's element may import by name (workbenches.ts SHARED), as files */
const PUBLIC = ['studio/index.ts', 'studio/react.ts', 'studio/ui.ts', 'studio/base.ts', 'lib/make.ts'].map((p) => join(UI, p));
const isPublic = (/** @type {string} */ file) => PUBLIC.includes(file);

/* the shell's own: from main.tsx, never into a workbench's entry (the shell loads those by name, as any plugin's), and
   the public modules with all they are made of: a workbench takes those by name, never their files */
const shell = reach([join(UI, 'main.tsx'), ...PUBLIC], isEntry);
/** @type {Map<string, Set<string>>} by workbench, what it reaches */
const reached = new Map(workbenches.map((name) => [name, reach(/** @type {string[]} */ (ENTRIES.get(name)), (f) => isEntry(f) && !ENTRIES.get(name)?.includes(f))]));
/** by file, the workbenches that reach it */
/** @type {Map<string, string[]>} */
const by = new Map();
for (const [name, files] of reached) for (const f of files) by.set(f, [...(by.get(f) ?? []), name]);
/* a workbench's own: reached by it alone and not by the shell; shared: by several, not the shell */
/** @type {Record<string, string[]>} by workbench, the files only it reaches (what moves with it), absolute */
export const ownFiles = {};
/** @type {Record<string, string[]>} by workbench, every file it reaches that is not the shell's (its own and those it shares with other workbenches), absolute */
export const workbenchFiles = {};
/* page code: the editor's (studio/ui/src) and the plugins' workbenches (plugins/<id>/src); what else the page imports
   (src/, studio/server/: code Node runs too) is the kernel's, wherever it is reached from */
const isPage = (/** @type {string} */ file) => file.startsWith(UI + sep) || /\/plugins\/[^/]+\/src\//.test(file.split(sep).join('/'));
const page = workbenches.map((name) => {
  const files = /** @type {Set<string>} */ (reached.get(name));
  const mine = [...files].filter((f) => !shell.has(f) && isPage(f));
  const own = mine.filter((f) => by.get(f)?.length === 1);
  ownFiles[name] = own;
  workbenchFiles[name] = mine;
  /* the doors: the kernel's files it imports directly, not public: the shell's page code, and code Node runs too. What
     its own folder has beside its page (`plugins/<id>/x.mjs`, which its server reads as well) is its own, no door */
  const home = join(PLUGINS, name) + sep;
  const doors = new Set(/** @type {string[]} */ ([]));
  for (const f of mine) {
    for (const to of pathsOf(f)) if (to && !isPublic(to) && !to.startsWith(home) && (shell.has(to) || !isPage(to))) doors.add(to);
  }
  return { name, own: own.length, ownLines: lines(own), doors: [...doors].map(rel).sort() };
});
const shared = [...by].filter(([f, names]) => names.length > 1 && !shell.has(f)).map(([f]) => f);
const uiAll = sources(UI, /\.tsx?$/);
const unreached = uiAll.filter((f) => !shell.has(f) && !by.has(f));

/* ── the rest of the kernel ──────────────────────────────────────────────── */

/* the kernel's Node code: its own files, and the commands' module beside Studio (plugin-command.mjs, client.mjs) */
const kernel = [...sources(join(PKG, 'src'), /\.mjs$/), ...sources(join(PKG, 'studio', 'server'), /\.mjs$/), ...sources(join(PKG, 'bin'), /\.mjs$/),
  ...sources(join(PKG, 'studio'), /\.mjs$/).filter((f) => dirname(f) === join(PKG, 'studio'))];
/* and its page code: the editor's own, whatever reaches it */
const kernelAll = [...kernel, ...uiAll];
/** Whether a file is a plugin's (the repository's plugins/). */
const inPlugins = (/** @type {string} */ file) => file.startsWith(PLUGINS + sep);
/** A file's code: its block comments and its line comments taken out (what it says, not what is said of it). */
const bare = (/** @type {string} */ file) => code(file).split('\n').map((line) => line.replace(/(^|[\s;,{}()])\/\/.*$/, '$1')).join('\n');

/* what the plugins say of themselves (their manifests): their ids, their workbenches, the files of a project they open
   and share, and their packages' names; what the kernel is not to name, as the plugins are its to read */
const pluginFolders = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const manifestOf = (/** @type {string} */ id) => {
  try { return JSON.parse(readFileSync(join(PLUGINS, id, 'plugin.json'), 'utf8'))?.extensions?.['dev.openfilm'] ?? {}; } catch { return {}; }
};
const packageOf = (/** @type {string} */ id) => {
  try { return JSON.parse(readFileSync(join(PLUGINS, id, 'package.json'), 'utf8')); } catch { return {}; }
};
/* a plugin's files, as their names are written: what it opens and shares that is a plain path (no pattern) */
const PLUGIN_FILES = [...new Set(pluginFolders.flatMap((id) => [...(manifestOf(id).opens ?? []), ...(manifestOf(id).shares ?? [])])
  .filter((p) => typeof p === 'string' && !/[*?[\]{}]/.test(p)))].sort();
const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/* a plugin's file named in code (`'film.html'`, `.openfilm/canvas.json`), a path into a plugin's folder
   (`plugins/film/`), or a plugin's routes by its id (`/api/plugins/film/`) */
const NAMES_PLUGIN = new RegExp([
  ...PLUGIN_FILES.map((f) => `(?<![\\w-])${escape(f)}(?![\\w-])`),
  `\\bplugins/(?:${pluginFolders.map(escape).join('|')})/`,
].join('|'), 'm');
const namesPluginFiles = kernelAll.flatMap((f) => (NAMES_PLUGIN.test(bare(f)) ? [rel(f)] : [])).sort();
/* the kernel's files reaching a plugin's files by path */
const reachesPlugins = kernelAll.filter((f) => pathsOf(f).some((to) => Boolean(to && inPlugins(to)))).map(rel).sort();
/* the kernel's files importing a plugin's package (`@openfilm/<id>`, its page side `@openfilm/film/page`) */
const PACKAGES = pluginFolders.map((id) => packageOf(id).name).filter((n) => typeof n === 'string');
const importsPlugins = kernelAll.filter((f) => importsOf(f).some((spec) => PACKAGES.some((name) => spec === name || spec.startsWith(`${name}/`)))).map(rel).sort();
/* the workbenches by their ids in a string of the kernel's code (`'cut'`); a line that copies, pastes or cuts, or makes
   a <canvas> or asks whether an element is one, is not counted (the words are everyday ones there) */
const IDS = [...new Set(pluginFolders.map((id) => manifestOf(id).workbench).filter((w) => typeof w === 'string' && !['color', 'stage', 'browser'].includes(w)))];
const NAMED = new RegExp(`['"\`](${IDS.map(escape).join('|')})['"\`]`, 'g');
const EVERYDAY = /clipboard|copy|paste|\baction\b|\bplace\b|createElement\(|\blocalName\b|mod\+x/i;
/* The profile's banner and avatar fields, and its profile/avatar endpoint, predate the Avatar workbench. */
const PROFILE_PHOTO = /(?:['"]banner['"]\s*[,|]\s*|['"]profile['"]\s*&&\s*parts\[2\]\s*===\s*)['"]avatar['"]/g;
/* a word that is a workbench's id and, in these files, something of their own: `avatar`, a subject of the library that
   speaks (saved so in its file); `canvas`, the home's other side (its two are `chat` and `canvas`); `cut`, a picture cut
   out of its ground, a board's things cut to be pasted, and the crop's button */
const OWN_WORDS = /** @type {const} */ ([
  [/(?:^|\/)(?:roles|role-parts|library-roles|subject-types|RoleNew|Subjects|SubjectColumn|SubjectSheet)\.[cm]?[jt]sx?$/, 'avatar'],
  [/\/chat-home\/(?:HomeStage|HomeSnow|home-mode)\.tsx?$/, 'canvas'],
  [/(?:\/server\/roles\.mjs|\/library-page\/(?:Board|SubjectSheet)\.tsx)$/, 'cut'],
]);
const ownWords = (/** @type {string} */ f) => OWN_WORDS.filter(([file]) => file.test(rel(f).replaceAll(sep, '/'))).map(([, word]) => String(word));
const namesWorkbench = kernelAll.filter((f) => !f.includes(`${sep}i18n${sep}`)).flatMap((f) => {
  const own = ownWords(f);
  const n = bare(f).replace(PROFILE_PHOTO, '').split('\n').reduce((sum, line) => sum + (EVERYDAY.test(line) ? 0 : [...line.matchAll(NAMED)].filter((m) => !own.includes(m[1])).length), 0);
  return n ? [{ file: rel(f), n }] : [];
}).sort((a, b) => b.n - a.n);
/* the kernel's tests reaching a plugin's files by path, or its routes by its id: they are the plugin's tests, or the
   product's (Studio with the plugins it comes with, e2e/) */
const tests = [...sources(join(PKG, 'src'), /\.test\.[cm]?[jt]sx?$/, true), ...sources(join(PKG, 'studio'), /\.test\.[cm]?[jt]sx?$/, true), ...sources(join(PKG, 'scripts'), /\.test\.[cm]?[jt]sx?$/, true)];
const testsReachPlugins = tests.filter((f) => pathsOf(f).some((to) => Boolean(to && inPlugins(to))) || NAMES_PLUGIN.test(bare(f))
  || importsOf(f).some((spec) => PACKAGES.some((name) => spec === name || spec.startsWith(`${name}/`)))).map(rel).sort();

/* ── the plugins' own folders: none reaches the kernel's insides, or another plugin's, by path (tests too) ── */

/** @type {Record<string, string[]>} by plugin, the kernel's files its own code imports by path (a public module, `openfilm/…`, is no path) */
const pluginImports = {};
/** @type {Record<string, string[]>} by plugin, the other plugins' files it reaches by path */
const pluginsReach = {};
for (const id of pluginFolders) {
  const own = sources(join(PLUGINS, id), /\.(mjs|js|ts|tsx)$/, true);
  const kernelUsed = new Set(/** @type {string[]} */ ([]));
  const othersUsed = new Set(/** @type {string[]} */ ([]));
  for (const f of own) {
    for (const to of pathsOf(f)) {
      if (!to || to === PLUGINS) continue;
      /* the plugins' folder itself is no kernel's either (the stage's lib/stage.js, copied into a project's stage/lib/,
         names the project's folder as `../../`) */
      if (!to.startsWith(PLUGINS + sep)) kernelUsed.add(rel(to));
      else if (!to.startsWith(join(PLUGINS, id) + sep)) othersUsed.add(rel(to));
    }
  }
  if (kernelUsed.size) pluginImports[id] = [...kernelUsed].sort();
  if (othersUsed.size) pluginsReach[id] = [...othersUsed].sort();
}

/* the shell importing a workbench's own code: never (it loads them by name, as any plugin's) */
const shellIntoWorkbench = [...shell].filter((f) => importsOf(f).some((spec) => {
  const to = resolveImport(f, spec);
  return Boolean(to && !shell.has(to) && by.has(to));
})).map(rel).sort();

/**
 * Where the line runs today: each workbench's own code and the shell's files it walks into (`doors`), the files only
 * workbenches share, the kernel's files that read or write the film and those naming a workbench, the plugins' own
 * folders' imports of the kernel's insides, and the shell's imports of a workbench's own code (none).
 */
export const report = {
  page: { workbenches: page, shared: { files: shared.length, lines: lines(shared) }, shell: { files: shell.size, lines: lines(shell) }, unreached: unreached.length, shellIntoWorkbench },
  kernel: { reachesPlugins, namesPluginFiles, importsPlugins, namesWorkbench, testsReachPlugins },
  plugins: { imports: pluginImports, reach: pluginsReach },
};

const main = resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (main && process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 1));
} else if (main) {
  const out = [];
  out.push('The page (studio/ui/src)');
  out.push(`  the shell reaches ${report.page.shell.files} files, ${report.page.shell.lines} lines; it imports a workbench's own code in ${shellIntoWorkbench.length}`);
  for (const w of page) out.push(`  ${w.name.padEnd(10)} its own: ${String(w.own).padStart(4)} files, ${String(w.ownLines).padStart(6)} lines; doors into the shell's files: ${w.doors.length}`);
  out.push(`  shared by workbenches only: ${report.page.shared.files} files, ${report.page.shared.lines} lines; reached by none: ${unreached.length}`);
  const list = (/** @type {string} */ title, /** @type {string[]} */ files) => out.push('', `${title} (${files.length}):`, ...files.slice(0, 25).map((f) => `  ${f}`));
  list('The kernel\'s files reaching a plugin\'s files by path', reachesPlugins);
  list('The kernel\'s files naming a plugin\'s files, folder or routes', namesPluginFiles);
  list('The kernel\'s files importing a plugin\'s package', importsPlugins);
  out.push('', `The kernel's files that name a workbench (${namesWorkbench.length}, ${namesWorkbench.reduce((n, x) => n + x.n, 0)} times):`, ...namesWorkbench.slice(0, 25).map((x) => `  ${String(x.n).padStart(3)}  ${x.file}`));
  list('The kernel\'s tests reaching a plugin', testsReachPlugins);
  out.push('', 'The plugins\' own folders importing the kernel\'s insides by path:', ...Object.entries(pluginImports).map(([id, files]) => `  ${id.padEnd(10)} ${files.length}: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ', …' : ''}`));
  out.push('', 'The plugins\' own folders reaching another plugin\'s by path:', ...Object.entries(pluginsReach).map(([id, files]) => `  ${id.padEnd(10)} ${files.length}: ${files.slice(0, 6).join(', ')}${files.length > 6 ? ', …' : ''}`));
  console.log(out.join('\n'));
}

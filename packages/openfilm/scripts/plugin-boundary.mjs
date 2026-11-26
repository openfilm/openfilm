#!/usr/bin/env node
// @ts-check
/**
 * `node scripts/plugin-boundary.mjs [--json]`: where the line between the kernel and the plugins runs today, read from
 * the imports alone (nothing is run). The plugins are to leave the `openfilm` package for packages of their own
 * (internal/plugin-system.md §12); this says how far that is, and is what an import-boundary test will hold to.
 *
 * The page (studio/ui/src): each workbench's entry (`src/plugins/<name>/index.tsx`, built as `openfilm/workbench/<name>`)
 * and what it reaches; the shell's own (`src/main.tsx`) and what it reaches. A file only workbenches reach goes with
 * them when they move (`own`, by workbench, or `shared` by several); one the shell reaches too is the kernel's, and one
 * a workbench imports of it is a door it walks through that must become public (`openfilm/studio`, `openfilm/film`) or
 * move. `public`: what the page's import map names for any plugin (workbenches.ts SHARED), allowed.
 *
 * The rest (src/, studio/server/, bin/): the kernel's files that know the film, those importing its reading and writing
 * (film-doc, timeline, closure, ops, person-merge, film-diff, render, look, host), which the film library will hold or
 * hook in; and the kernel's files naming a workbench by its id.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(PKG, 'studio', 'ui', 'src');
const rel = (/** @type {string} */ p) => relative(PKG, p).split(sep).join('/');

/** Every source file under `dir` (no tests, no built files). */
function sources(/** @type {string} */ dir, /** @type {RegExp} */ ext) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (ext.test(e.name) && !/\.test\.[cm]?[jt]sx?$/.test(e.name)) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
/** What a file imports, as written: its code's, not its comments' (a JSDoc type's `import()` is no dependency). */
const importsOf = (/** @type {string} */ file) => [...readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? m[3]);

/** The file an import names, from `from`; null for a package (react, lucide-react…) or what is not there. */
function resolveImport(/** @type {string} */ from, /** @type {string} */ spec) {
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

const workbenches = readdirSync(join(UI, 'plugins'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
/* a workbench's entry: its index, or, one without (the color workbench, drawn from its plugin's own element), its files */
const entriesOf = (/** @type {string} */ name) => {
  const index = resolveImport(join(UI, 'plugins', name, 'x'), './index');
  return index ? [index] : sources(join(UI, 'plugins', name), /\.tsx?$/);
};
const ENTRIES = new Map(workbenches.map((name) => [name, entriesOf(name)]));
const isEntry = (/** @type {string} */ file) => [...ENTRIES.values()].some((list) => list.includes(file));
/* the public modules a plugin's element may import by name (workbenches.ts SHARED), as files */
const PUBLIC = ['studio/index.ts', 'studio/react.ts', 'film/index.ts'].map((p) => join(UI, p));
const isPublic = (/** @type {string} */ file) => PUBLIC.includes(file);

/* the shell's own: from main.tsx, never into a workbench's entry (the shell loads those by name, as any plugin's) */
const shell = reach(join(UI, 'main.tsx'), isEntry);
/** @type {Map<string, Set<string>>} by workbench, what it reaches */
const reached = new Map(workbenches.map((name) => [name, reach(/** @type {string[]} */ (ENTRIES.get(name)), (f) => isEntry(f) && !ENTRIES.get(name)?.includes(f))]));
/** by file, the workbenches that reach it */
/** @type {Map<string, string[]>} */
const by = new Map();
for (const [name, files] of reached) for (const f of files) by.set(f, [...(by.get(f) ?? []), name]);
/* a workbench's own: reached by it alone and not by the shell; shared: by several, not the shell */
const page = workbenches.map((name) => {
  const files = /** @type {Set<string>} */ (reached.get(name));
  const own = [...files].filter((f) => !shell.has(f) && by.get(f)?.length === 1);
  /* the doors: files of the shell's it imports directly, not public */
  const doors = new Set(/** @type {string[]} */ ([]));
  for (const f of files) {
    if (shell.has(f)) continue;
    for (const spec of importsOf(f)) {
      const to = resolveImport(f, spec);
      if (to && shell.has(to) && !isPublic(to)) doors.add(to);
    }
  }
  return { name, own: own.length, ownLines: lines(own), doors: [...doors].map(rel).sort() };
});
const shared = [...by].filter(([f, names]) => names.length > 1 && !shell.has(f)).map(([f]) => f);
const uiAll = sources(UI, /\.tsx?$/);
const unreached = uiAll.filter((f) => !shell.has(f) && !by.has(f));

/* ── the rest of the kernel ──────────────────────────────────────────────── */

const FILM = /(^|\/)(film-doc|timeline|closure|ops|person-merge|film-diff|render|look|host)\.mjs$/;
const kernel = [...sources(join(PKG, 'src'), /\.mjs$/), ...sources(join(PKG, 'studio', 'server'), /\.mjs$/), ...sources(join(PKG, 'bin'), /\.mjs$/)];
const knowsFilm = kernel.filter((f) => !FILM.test(rel(f)) && importsOf(f).some((spec) => { const to = resolveImport(f, spec); return Boolean(to && FILM.test(rel(to))); }));
/* the workbenches' ids that are no everyday word (color, stage and browser are: a CSS property, the film's frame) */
const IDS = ['edit', 'canvas', 'screening', 'motion', 'composite'];
const NAMED = new RegExp(`['"\`](${IDS.join('|')})['"\`]`, 'g');
const namesWorkbench = [...kernel, ...uiAll.filter((f) => shell.has(f))].flatMap((f) => {
  const n = [...readFileSync(f, 'utf8').matchAll(NAMED)].length;
  return n ? [{ file: rel(f), n }] : [];
}).sort((a, b) => b.n - a.n);

const report = {
  page: { workbenches: page, shared: { files: shared.length, lines: lines(shared) }, shell: { files: shell.size, lines: lines(shell) }, unreached: unreached.length },
  kernel: { knowsFilm: knowsFilm.map(rel).sort(), namesWorkbench },
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 1));
} else {
  const out = [];
  out.push('The page (studio/ui/src)');
  out.push(`  the shell reaches ${report.page.shell.files} files, ${report.page.shell.lines} lines`);
  for (const w of page) out.push(`  ${w.name.padEnd(10)} its own: ${String(w.own).padStart(4)} files, ${String(w.ownLines).padStart(6)} lines; doors into the shell's files: ${w.doors.length}`);
  out.push(`  shared by workbenches only: ${report.page.shared.files} files, ${report.page.shared.lines} lines; reached by none: ${unreached.length}`);
  out.push('', `The kernel's files that read or write the film (${knowsFilm.length}):`, ...report.kernel.knowsFilm.map((f) => `  ${f}`));
  out.push('', `The kernel's files that name a workbench (${namesWorkbench.length}, ${namesWorkbench.reduce((n, x) => n + x.n, 0)} times):`, ...namesWorkbench.slice(0, 25).map((x) => `  ${String(x.n).padStart(3)}  ${x.file}`));
  console.log(out.join('\n'));
}

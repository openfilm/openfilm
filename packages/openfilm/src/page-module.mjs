// @ts-check
/**
 * A plugin's page module, built into one file as a plugin from the Community brings it: `<plugin>/ui.js` (its
 * package.json's `browser`) from `<plugin>/src/index.tsx` (plugins/README.md). Studio loads the module into its own page
 * and puts its element (the default export, a class that extends HTMLElement) where the plugin's workbench is.
 * OpenFilm's own plugins that ship with the app are built with the editor instead. `openfilm publish <folder> --build`
 * runs it before the check, so what is checked is what is shared; anyone's plugin, and OpenFilm's that leave the app,
 * build so, none with a copy of its own.
 *
 * - What the page has already is named, not built in: its import map gives React, Studio's public modules
 *   (`openfilm/studio`, `/react`, `/ui`, `/base`), `openfilm/make`, `openfilm/color`, the libraries' page sides
 *   (`@openfilm/film/page`) and the workbenches others add to (`openfilm/workbench/cut`); one that only adds to another
 *   workbench (its manifest's `extends`) has its `activate` called, and need bring no element.
 * - What the plugin draws with of its own is built in: lucide-react's icons, its words (`i18n/*.json`).
 * - The classes it draws with are compiled as Studio compiles its own (Tailwind 4, Studio's `dark` variant), only those its
 *   sources use, and put in the page once as a style of its own as the module loads (the newer in place of the older).
 *   The theme's variables these use are written with them, in Tailwind's own layer, so they never depend on which of
 *   them Studio's classes happen to use.
 *
 * Its tools (Vite, Tailwind 4 with @tailwindcss/vite, lucide-react) are the plugin's own dev dependencies, else those of
 * the OpenFilm running it (a checkout of openfilm/openfilm has them): they are not in OpenFilm's install, which no
 * person needs them in.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** What the page has already, named and never built in. */
const SHARED = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'openfilm/studio', 'openfilm/studio/react',
  'openfilm/studio/ui', 'openfilm/studio/base', 'openfilm/make', 'openfilm/color']);
/* another plugin's workbench a plugin adds to (its manifest's `extends`: `openfilm/workbench/cut`), the page's own too */
const external = (/** @type {string} */ id) => SHARED.has(id) || /^@openfilm\/[a-z0-9-]+\/page$/.test(id) || /^openfilm\/workbench\/[a-z0-9-]+$/.test(id);
const ENTRY = 'openfilm-page-module', STYLES = 'openfilm-page-module-styles';
const KERNEL = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * A package's folder, its real one (pnpm links them), from the first of `bases` that has it.
 * @param {string} id @param {string[]} bases folders whose node_modules are looked in, and above
 */
function packageDir(id, bases) {
  for (const base of bases) {
    for (const dir of createRequire(join(base, 'package.json')).resolve.paths(id) ?? []) {
      if (existsSync(join(dir, id, 'package.json'))) return realpathSync(join(dir, id));
    }
  }
  return null;
}

/**
 * Build a plugin's page module. → where it was written and its size. Throws with what is missing.
 * @param {string} folder the plugin's @param {{ tools?: string }} [options] another folder whose dev dependencies are
 *   the tools (an openfilm/openfilm checkout's packages/openfilm)
 * @returns {Promise<{ file: string, bytes: number, css: number }>}
 */
export async function buildPageModule(folder, { tools } = {}) {
  const plugin = resolve(folder);
  const name = basename(plugin);
  const source = join(plugin, 'src', 'index.tsx');
  if (!existsSync(source)) throw new Error(`${source} is not there: a page module is built from src/index.tsx.`);
  const pkg = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8'));
  if (typeof pkg.browser !== 'string') throw new Error(`${name}'s package.json names no \`browser\` module (ui.js) to build it into.`);
  const bases = [plugin, ...(tools ? [resolve(tools)] : []), KERNEL];
  const need = (/** @type {string} */ id) => {
    const dir = packageDir(id, bases);
    if (!dir) throw new Error(`${id} is not there: add it to the plugin's devDependencies (vite, tailwindcss, @tailwindcss/vite, lucide-react) and install them.`);
    return dir;
  };
  const load = (/** @type {string} */ path) => import(pathToFileURL(path).href);
  const fromDir = (/** @type {string} */ dir) => createRequire(join(dir, 'package.json'));
  const tailwindVite = need('@tailwindcss/vite');
  const { build } = await load(fromDir(need('vite')).resolve('vite'));
  const { compile, optimize } = await load(fromDir(tailwindVite).resolve('@tailwindcss/node'));
  const { Scanner } = await load(fromDir(tailwindVite).resolve('@tailwindcss/oxide'));
  const tailwind = need('tailwindcss');
  const lucide = need('lucide-react');

  /* its classes, compiled as Studio's (studio/ui/src/globals.css): `dark:` follows the app's theme, not the system's */
  const input = [
    '@layer theme, base, components, utilities;',
    `@import ${JSON.stringify(join(tailwind, 'theme.css'))} layer(theme);`,
    `@import ${JSON.stringify(join(tailwind, 'utilities.css'))} layer(utilities);`,
    "@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *));",
  ].join('\n');
  const compiler = await compile(input, { base: plugin, onDependency: () => {} });
  const scanner = new Scanner({ sources: [{ base: join(plugin, 'src'), pattern: '**/*', negated: false }] });
  /* readable, as the rest of the module is (a reviewer reads every line; one long line reads as hidden), and its note
     without Tailwind's address (an address in a plugin's code is one it may reach: the Community's checks ask for it) */
  const built = optimize(compiler.build(scanner.scan()), { minify: false });
  const css = (typeof built === 'string' ? built : built.code)
    .replace(/^\/\*! tailwindcss (v[\d.]+) \| MIT License \| https:\/\/tailwindcss\.com \*\//, '/* tailwindcss $1 | MIT License */');

  const styleId = `openfilm-plugin-${name}-styles`;
  /* its element, the default export, where it has one: one that only adds to another workbench (`extends`) has none */
  const element = /\bexport\s+default\b|\bas\s+default\b/.test(readFileSync(source, 'utf8'));
  const entry = `import css from '${STYLES}';
${element ? `import Element from ${JSON.stringify(source)};\n` : ''}export * from ${JSON.stringify(source)};
/* the classes it draws with, put in the page once (a newer version's in place of the older) */
const style = document.getElementById(${JSON.stringify(styleId)}) ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: ${JSON.stringify(styleId)} }));
style.textContent = css;
${element ? 'export default Element;\n' : ''}`;
  let version = '';
  try { version = String(JSON.parse(readFileSync(join(plugin, 'plugin.json'), 'utf8')).version ?? ''); } catch { /* none said */ }
  const banner = `// ${name}${version ? ` ${version}` : ''}: its page module, built from src/ by \`openfilm publish --build\` (Vite, Tailwind). Not to\n// be edited: change src/ and build it again. React, Studio's modules and @openfilm/film/page are the page's own.\n`;
  const out = mkdtempSync(join(tmpdir(), `page-module-${name}-`));
  try {
    await build({
      configFile: false, root: plugin, logLevel: 'warn', publicDir: false, envFile: false,
      esbuild: { jsx: 'automatic' },
      resolve: { alias: [{ find: /^lucide-react$/, replacement: lucide }] },
      plugins: [{
        name: 'openfilm-page-module', enforce: 'pre',
        /* the entry is asked for by its name made a path in the plugin's folder (Vite's lib.entry) */
        resolveId: (/** @type {string} */ id) => (id === STYLES ? `\0${STYLES}` : id === ENTRY || id === join(plugin, ENTRY) ? `\0${ENTRY}` : null),
        /* the styles as a template literal: their lines stay lines */
        load: (/** @type {string} */ id) => (id === `\0${ENTRY}` ? entry : id === `\0${STYLES}` ? `export default \`${css.replace(/[\\`]|\$\{/g, (/** @type {string} */ c) => `\\${c}`)}\`;` : null),
      }],
      build: {
        outDir: out, emptyOutDir: true, minify: false, sourcemap: false, target: 'es2022', copyPublicDir: false, reportCompressedSize: false,
        lib: { entry: ENTRY, formats: ['es'], fileName: () => 'ui.js' },
        rollupOptions: { external },
      },
    });
    const file = join(plugin, pkg.browser.replace(/^\.\//, ''));
    /* its note on top, after the build (whose last pass keeps no comment) */
    writeFileSync(file, banner + readFileSync(join(out, 'ui.js'), 'utf8'));
    return { file, bytes: statSync(file).size, css: css.length };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

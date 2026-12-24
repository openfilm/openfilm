/**
 * Builds the extension for Chrome and Edge (../extension) into a folder a browser can load, and with `--zip` the file
 * its stores take:
 *
 *   pnpm --filter @openfilm/desktop build:extension            → extension/dist/openfilm
 *   pnpm --filter @openfilm/desktop build:extension --zip      → and extension/dist/openfilm.zip
 *
 * To try it: chrome://extensions (edge://extensions), Developer mode, Load unpacked, that folder.
 */
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { EXTENSION_WORDS } from '../extension/i18n/words.mjs';
import { EXTENSION_PORTS } from '../src/extension-known.mjs';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(desktop, 'extension');

/** The languages as a browser calls them. */
const LOCALES = { en: 'en', 'zh-CN': 'zh_CN', ja: 'ja', ko: 'ko', es: 'es' };

/** @param {string} to @param {{ manifest?: (had: Record<string, any>) => Record<string, any> }} [o] `manifest`: changes it (a test's own copy) */
export async function buildExtension(to, { manifest = (had) => had } = {}) {
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  const { version } = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'));
  const had = JSON.parse(await readFile(join(from, 'manifest.json'), 'utf8'));
  const made = manifest({ ...had, version: version.replace(/-.*$/, ''), host_permissions: EXTENSION_PORTS.map((port) => `http://127.0.0.1:${port}/*`) });
  await writeFile(join(to, 'manifest.json'), `${JSON.stringify(made, null, 2)}\n`);
  for (const [language, { about }] of Object.entries(EXTENSION_WORDS)) {
    await mkdir(join(to, '_locales', LOCALES[language]), { recursive: true });
    await writeFile(join(to, '_locales', LOCALES[language], 'messages.json'), `${JSON.stringify({ about: { message: about } }, null, 2)}\n`);
  }
  await cp(join(from, 'icons'), join(to, 'icons'), { recursive: true });
  for (const file of ['home.html', 'home.css']) await cp(join(from, 'src', file), join(to, file));
  /* one file each: what is put on a page can not load another */
  for (const name of ['page', 'worker', 'home']) {
    await build({
      configFile: false, logLevel: 'warn', root: from, publicDir: false,
      build: {
        outDir: to, emptyOutDir: false, target: 'chrome120', copyPublicDir: false, minify: name === 'page' ? 'esbuild' : false,
        lib: { entry: join(from, 'src', `${name}.mjs`), formats: ['iife'], name: `openfilm_${name}`, fileName: () => `${name}.js` },
      },
    });
  }
  return to;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const to = await buildExtension(join(from, 'dist', 'openfilm'));
  console.log(`the extension is in ${to}`);
  if (process.argv.includes('--zip')) {
    /* a store gives it a key, and so an id, of its own (src/extension-known.mjs) */
    const zip = join(from, 'dist', 'openfilm.zip'), scratch = await mkdtemp(join(tmpdir(), 'openfilm-extension-'));
    try {
      const sent = await buildExtension(join(scratch, 'sent'), { manifest: ({ key: _, ...rest }) => rest });
      await rm(zip, { force: true });
      if (process.platform === 'win32') execFileSync('tar', ['-a', '-cf', zip, '-C', sent, '.']);
      else execFileSync('zip', ['-qr', zip, '.'], { cwd: sent });
      console.log(`for the stores: ${zip}`);
    } finally { await rm(scratch, { recursive: true, force: true }); }
  }
}

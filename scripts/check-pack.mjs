#!/usr/bin/env node
/**
 * `pnpm check:pack`: packs the package npm gets (`openfilm`) as the release publishes it,
 * lists every file in each tarball, and fails when one holds what it must not or lacks what it needs.
 *
 * It packs with `pnpm pack`, not `npm pack --dry-run`: the release publishes with `pnpm publish` (changesets uses the
 * workspace's package manager), which packs the same way: it runs prepack and postpack and replaces `workspace:` ranges.
 *
 *   every package   no tests, fixtures, tsconfigs, dev state or scripts; no `workspace:` range; not private; every
 *                   file its package.json points at (main, types, bin, exports) is in the tarball
 *   openfilm        product.json is the official one (prepack), and the checkout's own is back afterwards (postpack);
 *                   Studio's built editor is in
 *
 *   node scripts/check-pack.mjs
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { verifyPackageNotices } from './package-notices.mjs';
import { modelWeights } from './model-weights.mjs';

const ROOT = join(import.meta.dirname, '..');
const PACKAGES = [
  { name: 'openfilm', dir: 'packages/openfilm' },
];

/** What a published package never holds. */
const FORBIDDEN = [
  [/^library\/(pairs|voices)\//, 'a voice sample without redistribution clearance'],
  [modelWeights, 'a model weight file'],
  [/^models\/(?!vision\/(?:README\.md|licenses\/[^/]+\.txt)$)/, 'model data outside the license notices'],
  [/(^|\/)(test|tests|fixtures?|__fixtures__)\//, 'a test folder'],
  [/\.test\.[cm]?[jt]sx?$/, 'a test'],
  [/(^|\/)tsconfig[^/]*\.json$/, 'a tsconfig'],
  [/\.tsbuildinfo$/, 'a TypeScript build cache'],
  [/(^|\/)(\.dev|\.release|node_modules|scripts)\//, 'dev state or scripts'],
  [/(^|\/)\.env/, 'an env file'],
  [/(^|\/)\.DS_Store$/, 'a Finder file'],
  [/(^|\/)product\.official\.json$/, 'the official product file (it goes in as product.json)'],
];

const problems = [];
const problem = (pkg, text) => problems.push(`${pkg}: ${text}`);
const tar = (args, encoding = 'utf8') => execFileSync('tar', args, { encoding, maxBuffer: 64 * 1024 * 1024 });

// The release can be built on a Mac, so inspect the PE header without
// executing the Windows helper. Reject stubs, Git LFS pointers and DLLs.
function windowsX64Program(bytes) {
  if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d) return false;
  const pe = bytes.readUInt32LE(0x3c);
  return pe >= 64 && pe + 26 <= bytes.length && bytes.readUInt32LE(pe) === 0x4550 &&
    bytes.readUInt16LE(pe + 4) === 0x8664 && (bytes.readUInt16LE(pe + 22) & 0x2002) === 2 &&
    bytes.readUInt16LE(pe + 24) === 0x20b;
}

/**
 * The repository's own faces of a package, which its tarball need not hold: the page side of Studio and of making
 * (`openfilm/studio`, `openfilm/make`, TypeScript that Vite builds into studio/ui/dist with the plugins' pages) and the
 * tests' helpers (`openfilm/testing/*`). Nothing the package runs imports them; the plugins in the checkout and their
 * tests do.
 */
const REPO_ONLY_EXPORTS = { openfilm: new Set(['./studio', './make', './testing/fake-community', './testing/show-workbench']) };

/** The files a package.json points at, as tarball paths (patterns with `*` are left out). */
function pointedAt(manifest) {
  const out = new Set();
  const add = (value) => {
    if (typeof value === 'string') { if (!value.includes('*')) out.add(value.replace(/^\.\//, '')); }
    else if (value && typeof value === 'object') Object.values(value).forEach(add);
  };
  const repoOnly = REPO_ONLY_EXPORTS[/** @type {keyof typeof REPO_ONLY_EXPORTS} */ (manifest.name)] ?? new Set();
  for (const field of ['main', 'module', 'types', 'bin']) add(manifest[field]);
  if (manifest.exports && typeof manifest.exports === 'object') {
    for (const [key, value] of Object.entries(manifest.exports)) if (!repoOnly.has(key)) add(value);
  } else add(manifest.exports);
  return out;
}

const tmp = mkdtempSync(join(tmpdir(), 'check-pack-'));
try {
  for (const { name, dir } of PACKAGES) {
    const pkgDir = join(ROOT, dir);
    const productBefore = name === 'openfilm' ? readFileSync(join(pkgDir, 'product.json')) : null;
    const dest = join(tmp, name.replace(/[@/]/g, '_'));
    execFileSync('pnpm', ['pack', '--pack-destination', dest], { cwd: pkgDir, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
    const tgz = join(dest, readdirSync(dest).find((f) => f.endsWith('.tgz')));
    // Windows bsdtar terminates each entry with CRLF. Keep file names
    // byte-for-byte intact apart from the line ending and package prefix.
    console.log('Tarball SHA-256: ' + createHash('sha256').update(readFileSync(tgz)).digest('hex'));
    const files = tar(['-tzf', tgz]).split(/\r?\n/).filter(Boolean).map((f) => f.replace(/^package\//, ''));
    const read = (file, encoding = 'utf8') => tar(['-xzOf', tgz, `package/${file}`], encoding);
    const manifest = JSON.parse(read('package.json'));

    console.log(`\n${manifest.name}@${manifest.version}: ${files.length} files`);
    for (const file of [...files].sort()) console.log(`  ${file}`);

    for (const file of files) {
      for (const [pattern, what] of FORBIDDEN) if (pattern.test(file)) problem(name, `${file} is ${what}`);
    }
    if (manifest.private) problem(name, 'package.json says private');
    for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [dep, range] of Object.entries(manifest[field] ?? {})) {
        if (String(range).startsWith('workspace:')) problem(name, `${field}: ${dep}@${range}`);
      }
    }
    const listed = new Set(files);
    for (const file of pointedAt(manifest)) if (!listed.has(file)) problem(name, `package.json points at ${file}, which is not in the package`);

    if (name === 'openfilm') {
      const doubao = JSON.parse(read('plugins/doubao/plugin.json')).extensions['dev.openfilm'].service;
      for (const voice of doubao.libraryVoices ?? []) {
        if (voice.sample?.startsWith('pairs/') && !listed.has('library/' + voice.sample)) {
          problem(name, 'missing local podcast preview advertised by Doubao: ' + voice.sample);
        }
      }
      if (manifest.license !== 'MIT') problem(name, 'expected MIT for OpenFilm');
      verifyPackageNotices((file) => listed.has(file) ? read(file, null) : null);

      // A local pack builds the host helper. The npm release must also serve the other desktop targets.
      const targets = new Set([`${process.platform}-${process.arch}`]);
      if (process.argv.includes('--release')) {
        for (const target of ['darwin-arm64', 'linux-x64', 'win32-x64']) targets.add(target);
      }
      for (const target of targets) {
        const file = `bin/color-ledger/${target}/openfilm-color-ledger${target.startsWith('win32-') ? '.exe' : ''}`;
        if (!listed.has(file)) problem(name, `missing color ledger ${file}`);
        else if (!read(file, null).equals(readFileSync(join(pkgDir, file)))) problem(name, `changed color ledger ${file}`);
      }

      // These are loaded dynamically. The JS fallback can mask a broken package.
      for (const file of ['src/hevc-index.wasm', 'src/hevc-index.win32-x64.node', 'plugins/film/lib/hevc-preview-surfaces.mjs']) {
        if (!listed.has(file)) problem(name, `missing HEVC preview dependency ${file}`);
      }
      const helper = 'src/native-preview/openfilm-preview.exe';
      if (manifest.exports?.['./kernel/native-preview'] !== `./${helper}`) problem(name, 'incorrect native preview export');
      if (!listed.has(helper) || !windowsX64Program(read(helper, null))) problem(name, `missing or invalid x64 helper ${helper}`);
      // Exports are made without these two as well, only slower: nothing else says that one is missing. Never without what
      // the libraries in them ask to be passed on.
      for (const kind of ['compose', 'grade']) {
        const drawing = `src/native-${kind}/openfilm-${kind}.exe`, notices = `src/native-${kind}/NOTICE.txt`;
        if (!listed.has(drawing) || !windowsX64Program(read(drawing, null))) problem(name, `missing or invalid x64 helper ${drawing}`);
        if (!listed.has(notices)) problem(name, `missing ${notices}, the licenses of the libraries in ${drawing}`);
      }
      const packed = JSON.parse(read('product.json'));
      const official = JSON.parse(readFileSync(join(pkgDir, 'product.official.json'), 'utf8'));
      if (!isDeepStrictEqual(packed, official)) problem(name, 'product.json in the package is not product.official.json');
      else console.log(`  product.json: official (updates ${packed.desktop.updates})`);
      if (!readFileSync(join(pkgDir, 'product.json')).equals(productBefore)) problem(name, "the checkout's product.json was not restored after packing");
      if (!listed.has('studio/ui/dist/index.html')) problem(name, "Studio's editor is not built (studio/ui/dist)");
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`\n${problems.length} problems:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('\nThe packages hold what they should.');

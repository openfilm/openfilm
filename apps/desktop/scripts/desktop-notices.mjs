import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join } from 'node:path';
import { noticesFile, packageLicenses, verifyStudioNotices } from '../../../scripts/third-party.mjs';
import { verifyPackageNotices } from '../../../scripts/package-notices.mjs';
import { sourceManifest, serializeManifest } from '../../../scripts/source-manifest.mjs';

const protocol = join(import.meta.dirname, '../../../packages/openfilm');

// The dry-run inventory may include chunks served by a running checkout. Do
// not copy them into the release package or overwrite its fresh Vite output.
export function copyPackageInputs(source, target, files) {
  for (const { path } of files) {
    const name = path.replaceAll('\\', '/');
    if (isAbsolute(name) || name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw Error('Unexpected package path ' + path);
    }
    if (name.startsWith('studio/ui/dist/')) continue;
    const destination = join(target, name);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(source, name), destination);
  }
}

// npm's installed tree is different from pnpm's build tree (notably --omit=optional).
// Collect nested versions as well as top-level and scoped packages before ASAR packaging.
export function installedPackages(dir) {
  const found = [];
  function scan(folder) {
    if (!existsSync(folder)) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = join(folder, entry.name);
      if (entry.name.startsWith('@')) scan(path);
      else {
        if (entry.name !== 'openfilm') found.push(path);
        scan(join(path, 'node_modules'));
      }
    }
  }
  scan(dir);
  return found;
}

// electron-builder can omit peer dependencies present in the npm staging tree.
// Match its final manifests by name and version, even when it hoists packages.
export function packagedPackages(resources, modules, editorDist) {
  const require = createRequire(import.meta.url);
  const builder = createRequire(require.resolve('electron-builder'));
  const { listPackage, extractFile } = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
  const file = join(resources, 'app.asar');
  verifyPackageNotices((name) => extractFile(file, 'node_modules/openfilm/' + name), editorDist);
  const shell = 'shell/dist/' + noticesFile;
  if (!extractFile(file, shell).equals(readFileSync(join(modules, '..', shell)))) throw Error('Changed ASAR notice ' + shell);
  const wanted = new Set();
  for (const path of listPackage(file)) {
    const entry = path.replaceAll('\\', '/').replace(/^\//, '');
    if (/^node_modules\/openfilm\/library\/(pairs|voices)\//.test(entry)) {
      throw Error('Unexpected voice recording in the desktop bundle: ' + entry);
    }
    if (!/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)+package\.json$/.test(entry)) continue;
    const { name, version } = JSON.parse(extractFile(file, entry));
    if (name !== 'openfilm') wanted.add(name + '@' + version);
  }
  const matches = installedPackages(modules).filter((dir) => {
    const { name, version } = JSON.parse(readFileSync(join(dir, 'package.json')));
    return wanted.delete(name + '@' + version);
  });
  if (wanted.size) throw Error('No staged license source for ' + [...wanted].join(', '));
  return matches;
}

function desktopFiles(resources, stage, target, electron, editorDist) {
  const modules = join(stage, 'node_modules');
  const studio = join(modules, 'openfilm');
  const materials = readFileSync(join(studio, 'THIRD_PARTY_NOTICES.md'));
  if (!materials.equals(readFileSync(join(protocol, 'THIRD_PARTY_NOTICES.md')))) throw Error('Stale desktop notices');
  const shell = readFileSync(join(stage, 'shell/dist', noticesFile), 'utf8');
  const editor = readFileSync(join(studio, 'studio/ui/dist', noticesFile), 'utf8');
  verifyStudioNotices(shell, protocol, 'shell');
  verifyStudioNotices(editor);
  const packages = packageLicenses(protocol, packagedPackages(resources, modules, editorDist));
  if (!packages.includes('\nelectron-updater@')) throw Error('Desktop dependency inventory is incomplete');
  return {
    'THIRD_PARTY_NOTICES.md': materials,
    'SOURCES.md': readFileSync(join(studio, 'licenses/SOURCES.md')),
    'EDITOR_SOURCES.json': readFileSync(join(studio, 'licenses/EDITOR_SOURCES.json')),
    'MEDIA-SOURCES.md': readFileSync(join(protocol, '../../docs/media-sources.md')),
    'SOURCE-MANIFEST.json': serializeManifest(sourceManifest([target], electron)),
    [noticesFile]: shell,
    'STUDIO_LICENSES.txt': editor,
    'DESKTOP_DEPENDENCIES.txt': packages,
  };
}

export function writeDesktopNotices(resources, stage, target, electron, editorDist) {
  const folder = join(resources, 'licenses');
  mkdirSync(folder, { recursive: true });
  for (const [name, data] of Object.entries(desktopFiles(resources, stage, target, electron, editorDist))) writeFileSync(join(folder, name), data);
}

export function verifyDesktopNotices(resources, stage, target, electron, editorDist) {
  for (const [name, data] of Object.entries(desktopFiles(resources, stage, target, electron, editorDist))) {
    if (!readFileSync(join(resources, 'licenses', name)).equals(Buffer.from(data))) throw Error('Changed notice ' + name);
  }
  if (!readFileSync(join(resources, 'runtime/node/LICENSE'), 'utf8').includes('Node.js')) throw Error('Missing Node.js license');
}

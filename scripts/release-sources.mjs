/**
 * Retain a separate set of reviewed inputs. A forge can regenerate tarballs,
 * a dependency may disappear and even identical Gitiles trees can have new
 * timestamps. Release verification therefore reads the pinned copies directly.
 * Never extract archives, run upstream scripts or publish these files here.
 */
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { sourceManifest, serializeManifest } from './source-manifest.mjs';
import { verifyDownload, verifyStored } from './source-download.mjs';

const root = new URL('../', import.meta.url);

function record(path, bytes) {
  return {
    path, file: path.split('/').at(-1), size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function companionFiles(manifest) {
  const paths = {
    'SOURCES.md': 'packages/openfilm/licenses/SOURCES.md',
    'EDITOR_SOURCES.json': 'packages/openfilm/licenses/EDITOR_SOURCES.json',
    'THIRD_PARTY_NOTICES.md': 'packages/openfilm/THIRD_PARTY_NOTICES.md',
    'LICENSE.OpenFilm.txt': 'LICENSE',
  };
  if (manifest.targets) Object.assign(paths, {
    'MEDIA-SOURCES.md': 'docs/media-sources.md',
    'ELECTRON-SOURCE.txt': 'apps/desktop/scripts/ELECTRON-SOURCE.txt',
    'COPYING.GPLv3': 'apps/desktop/src/ffmpeg-GPLv3.txt',
  });
  const entries = new Map([['SOURCE-MANIFEST.json', Buffer.from(serializeManifest(manifest))]]);
  for (const [name, path] of Object.entries(paths)) entries.set(name, await readFile(new URL(path, root)));
  const rows = [...manifest.files, ...Array.from(entries, ([path, bytes]) => record(path, bytes))];
  entries.set('SHA256SUMS', Buffer.from(rows.map(({ path, sha256 }) => sha256 + '  ' + path + '\n').join('')));
  return entries;
}

function expectedInputs(manifest) {
  const seen = new Set();
  for (const item of manifest.files) {
    if (!['editor', 'browser-inputs', 'ff-inputs'].some(group => item.path === group + '/' + item.file) ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(item.file) || seen.has(item.path.toLowerCase())) {
      throw Error('Invalid source path: ' + item.path);
    }
    seen.add(item.path.toLowerCase());
  }
  if (!seen.size) throw Error('Empty source inventory');
}

// A private HTTPS cache may use a read-only, directory-scoped query token.
// Do not put that token, or the cache address, into the public manifest.
export async function checkRetained(location, manifest = sourceManifest()) {
  if (!location) throw Error('Provide OPENFILM_SOURCE_CACHE or --from with the retained source directory or HTTPS prefix before uploading.');
  expectedInputs(manifest);
  const companions = await companionFiles(manifest);
  const records = [...Array.from(companions, ([path, bytes]) => record(path, bytes)), ...manifest.files];
  const remote = location.includes('://');
  if (remote && (!location.startsWith('https://') || !URL.canParse(location))) {
    throw Error('Use a valid HTTPS prefix for a remote source cache');
  }
  for (const item of records) {
    if (remote) {
      const url = new URL(location);
      url.pathname = url.pathname.replace(/\/$/, '') + '/' + item.path;
      try {
        await verifyDownload({ ...item, url: url.href });
      } catch {
        throw Error('Remote source file missing or changed: ' + item.path);
      }
    } else {
      const path = join(location, item.path);
      if (item.path.includes('/') && !(await lstat(join(location, item.path.split('/')[0]))).isDirectory()) {
        throw Error('Expected an ordinary source directory for ' + item.path);
      }
      await verifyStored(item, path);
    }
  }
  return manifest.files.length;
}

// Only copy files selected by the checked-in allow-list. Refuse to replace an
// existing folder, including when the destination is a previous release.
export async function prepareSources(from, out, manifest = sourceManifest()) {
  if (!from || !out || from.includes('://')) throw Error('Use --from <local inputs> --out <new directory>');
  expectedInputs(manifest);
  const target = resolve(out);
  await mkdir(target);
  try {
    for (const group of new Set(manifest.files.map(item => item.path.split('/')[0]))) {
      if (!(await lstat(join(from, group))).isDirectory()) throw Error('Invalid source directory ' + group);
      await mkdir(join(target, group));
    }
    for (const item of manifest.files) {
      const source = join(from, item.path);
      if (!(await lstat(source)).isFile()) throw Error('Invalid source file ' + item.path);
      await copyFile(source, join(target, item.path), constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    }
    for (const [file, bytes] of await companionFiles(manifest)) {
      await writeFile(join(target, file), bytes, { flag: 'wx' });
    }
    return await checkRetained(target, manifest);
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}

export function sourceReview(manifest) {
  return [...new Set([...(manifest.browserReview ?? []), ...Object.values(manifest.targets ?? {}).flatMap(t => t.review)])];
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    from: { type: 'string' }, out: { type: 'string' }, editor: { type: 'boolean' }, prepare: { type: 'boolean' },
  } });
  const manifest = sourceManifest(values.editor ? [] : undefined);
  const count = values.prepare
    ? await prepareSources(values.from, values.out, manifest)
    : await checkRetained(values.from || process.env.OPENFILM_SOURCE_CACHE, manifest);
  console.log('Verified ' + count + ' retained source inputs and accompanying documents.');
  for (const gap of sourceReview(manifest)) {
    console.warn('Review: ' + gap);
  }
}

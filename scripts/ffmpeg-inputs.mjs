/**
 * The source cache is separate from product downloads. The hashes pin the
 * actual archives we reviewed. Recheck the upstream revision before replacing
 * a cache entry, even if a forge regenerated the archive under the same URL.
 *
 * "member" is extracted from the ZIP identified by archiveSha256. For
 * "gitArchive" entries, clone url and run git archive --format=tar.gz
 * <revision> [paths...] in the checkout, using the recorded path list.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { ffmpegAssets, sourceNote } from '../apps/desktop/src/ffmpeg-runtime.mjs';

const manifests = JSON.parse(readFileSync(new URL('./ffmpeg-inputs.json', import.meta.url), 'utf8'));

function manifest(target) {
  const matched = manifests.filter(({ assets }) => Object.hasOwn(assets, target));
  if (matched.length !== 1) throw new Error(`Missing or duplicate FFmpeg source manifest for ${target}`);
  const { assets, files } = matched[0];
  const actual = ffmpegAssets(target);
  if (JSON.stringify(actual.map(({ sha256 }) => sha256)) !== JSON.stringify(assets[target])) {
    throw new Error(`FFmpeg binary changed for ${target}. Review the source inputs and refresh the manifest.`);
  }
  const note = sourceNote(target);
  const names = new Set();
  for (const item of files) {
    const { file, url, sha256, size, kind, revision } = item;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9.+_-]*$/.test(file) || names.has(file.toLowerCase()) ||
        !url.startsWith('https://') || !/^[a-f0-9]{64}$/.test(sha256) ||
        !Number.isSafeInteger(size) || size <= 0 || !revision ||
        !['ffmpeg', 'dependency', 'build', 'notice'].includes(kind)) {
      throw new Error(`Invalid FFmpeg source record for ${target}: ${file}`);
    }
    names.add(file.toLowerCase());
    if (kind === 'ffmpeg' || kind === 'build') {
      if (!note.includes(url) || !url.endsWith('/' + revision + '.tar.gz')) {
        throw new Error(`FFmpeg source mismatch for ${target}: ${file}`);
      }
    }
    if (kind === 'notice' && !actual.some(asset => asset.url === url &&
        asset.sha256 === item.archiveSha256 && item.member === asset.folder + '/README.txt')) {
      throw new Error(`Unrecognized FFmpeg notice for ${target}: ${file}`);
    }
  }
  for (const required of ['ffmpeg', target === 'win32-x64' ? 'notice' : 'build']) {
    if (files.filter(({ kind }) => kind === required).length !== 1) {
      throw new Error(`Expected one ${required} record for ${target}`);
    }
  }
  return matched[0];
}

export function ffmpegInputs(target) {
  return structuredClone(manifest(target).files);
}

/** Successful checksum checks do not imply a complete set of corresponding sources. */
export function ffmpegGaps(target) {
  return [...manifest(target).gaps];
}

export async function verifyFfmpegInputs(directory, target) {
  for (const { file, sha256, size } of ffmpegInputs(target)) {
    const path = join(directory, file);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size !== size) throw new Error(`Invalid FFmpeg source file or size: ${file}`);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest('hex') !== sha256) throw new Error(`FFmpeg source SHA-256 mismatch: ${file}`);
  }
}

if (import.meta.main) {
  const [, , directory, target] = process.argv;
  if (!directory) throw new Error('Usage: node scripts/ffmpeg-inputs.mjs <directory> [target]');
  for (const key of target ? [target] : manifests.flatMap(({ assets }) => Object.keys(assets))) {
    await verifyFfmpegInputs(directory, key);
    console.log(`${key}: verified ${ffmpegInputs(key).length} files.`);
    for (const gap of ffmpegGaps(key)) console.warn(gap);
  }
}

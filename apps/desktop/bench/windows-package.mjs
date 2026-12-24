/**
 * Compare the Windows dependency filter on an existing unpacked app, read-only.
 *   node apps/desktop/bench/windows-package.mjs <win-unpacked>
 * Counts installed files and uncompressed bytes. The ASAR itself and runtime
 * tools are outside this comparison. No download or installer is required.
 */
import { readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { WINDOWS_DEPENDENCY_EXCLUDE } from '../scripts/installer-files.mjs';

if (!process.argv[2]) throw new Error('Pass the path to a Windows unpacked app');
const root = resolve(process.argv[2], 'resources/app.asar.unpacked');
const require = createRequire(import.meta.url);
const { getNodeModuleFileMatcher } = createRequire(require.resolve('electron-builder'))('app-builder-lib/out/fileMatcher');
const include = getNodeModuleFileMatcher(root, '', s => s, {}, {
  config: { files: ['node_modules/**/*', WINDOWS_DEPENDENCY_EXCLUDE] }, debugLogger: { isEnabled: false },
}).createFilter();
const before = { files: 0, bytes: 0 };
const after = { files: 0, bytes: 0 };
for (const entry of readdirSync(join(root, 'node_modules'), { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  const { size } = statSync(path);
  before.files++;
  before.bytes += size;
  if (include(path, entry)) {
    after.files++;
    after.bytes += size;
  } else if (!/(\.d\.[mc]?ts(\.map)?|\.[mc]?js\.map)$/.test(entry.name)) {
    throw new Error('Unexpected exclusion of ' + path);
  }
}
const removed = { files: before.files - after.files, bytes: before.bytes - after.bytes };
console.log(JSON.stringify({ before, after, removed }, null, 2));

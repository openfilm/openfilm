/** Run after pnpm build. No registry access. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sourceManifest } from './source-manifest.mjs';
import { noticesFile, verifyStudioNotices } from './third-party.mjs';

const root = join(import.meta.dirname, '..');
console.log('Reviewed source inventory:', sourceManifest().files.length, 'unique inputs');
for (const [target, ui] of [['studio', 'packages/openfilm/studio/ui'], ['shell', 'apps/desktop/shell']]) {
  const notices = readFileSync(join(root, ui, 'dist', noticesFile), 'utf8');
  verifyStudioNotices(notices, undefined, target);
  if (ui === 'apps/desktop/shell' && !notices.includes('\nlexical@')) throw Error('Missing desktop editor credits');
  console.log(ui, notices.match(/^Package index \(\d+\)/m)[0]);
}

// A shared browser cache can contain shells from several Playwright
// releases. Only the revision selected by the launching copy can use
// a compiler installed beside it. The packager supplies its staged copy.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @param {string} browsers @param {string} [playwright] */
export function windowsHeadlessShell(browsers, playwright) {
  if (!browsers || browsers === '0') return null;
  const home = playwright ?? dirname(fileURLToPath(import.meta.resolve('playwright-core/package.json')));
  const { browsers: entries } = JSON.parse(readFileSync(join(home, 'browsers.json'), 'utf8'));
  const shell = entries.find((/** @type {{ name: string }} */ entry) => entry.name === 'chromium-headless-shell');
  const override = shell?.revisionOverrides?.win64;
  const revision = override || shell?.revision;
  if (!/^\d+$/.test(revision)) return null;
  const prefix = override ? 'chromium_headless_shell_win64_special' : 'chromium_headless_shell';
  const dir = join(browsers, prefix + '-' + revision, 'chrome-headless-shell-win64');
  return statSync(join(dir, 'chrome-headless-shell.exe'), { throwIfNoEntry: false })?.isFile() ? dir : null;
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dawnSwitches } from './browser.mjs';

const fxc = ['--disable-dawn-features=use_dxc'];

test('a Windows headless browser compiles shaders with dxcompiler.dll where it has it, else with the compiler in Windows', (t) => {
  const browsers = mkdtempSync(join(tmpdir(), 'of-browsers-'));
  t.after(() => rmSync(browsers, { recursive: true, force: true }));
  const on = (/** @type {string | undefined} */ folder, /** @type {string[]} */ args = []) => dawnSwitches(args, { platform: 'win32', browsers: folder });
  assert.deepEqual(on(undefined), fxc, 'the browser Playwright downloaded to its own folder');
  assert.deepEqual(on(join(browsers, 'not-there')), fxc);

  const stale = join(browsers, 'chromium_headless_shell-1', 'chrome-headless-shell-win64');
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, 'dxcompiler.dll'), '');
  writeFileSync(join(stale, 'chrome-headless-shell.exe'), '');
  const manifest = new URL('browsers.json', import.meta.resolve('playwright-core/package.json'));
  const entries = JSON.parse(readFileSync(manifest, 'utf8')).browsers;
  const { revision } = entries.find((/** @type {{ name: string }} */ b) => b.name === 'chromium-headless-shell');
  const shell = join(browsers, 'chromium_headless_shell-' + revision, 'chrome-headless-shell-win64');
  mkdirSync(shell, { recursive: true });
  writeFileSync(join(shell, 'chrome-headless-shell.exe'), '');
  assert.deepEqual(on(browsers), fxc, 'another installed revision cannot supply the DLL');
  writeFileSync(join(shell, 'dxcompiler.dll'), '');
  assert.deepEqual(on(browsers), [], 'the desktop app\'s');
});

test('the shader compiler a caller asks for is left as it is, and other systems have one of their own', () => {
  for (const asked of [...fxc, '--enable-dawn-features=use_dxc']) assert.deepEqual(dawnSwitches([asked], { platform: 'win32', browsers: undefined }), []);
  for (const platform of /** @type {const} */ (['darwin', 'linux'])) assert.deepEqual(dawnSwitches([], { platform, browsers: undefined }), []);
});

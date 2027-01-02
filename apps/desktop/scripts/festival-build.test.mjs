import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FESTIVAL_UNTIL, PREVIEW, checkFestivalPages, checkFestivalSettings, devFestivalFlag, festivalIn, festivalRequired } from './festival-build.mjs';

const during = Date.parse('2027-01-05T00:00:00+08:00');
const script = fileURLToPath(new URL('./release.mjs', import.meta.url));
const festival = new URL('../../../packages/openfilm/studio/ui/src/components/festival/', import.meta.url);

test('Dev includes live activities during the festival and respects explicit settings', () => {
  assert.equal(devFestivalFlag({}, '0.6.4', during), '1');
  assert.equal(devFestivalFlag({}, '0.6.4', FESTIVAL_UNTIL), '0');
  assert.equal(devFestivalFlag({ OPENFILM_FESTIVAL_2027: '0' }, '0.6.4', during), '0');
  assert.equal(devFestivalFlag({ VITE_OPENFILM_FESTIVAL_2027: '0' }, '0.6.4', during), '0');
  assert.equal(devFestivalFlag({ VITE_OPENFILM_FESTIVAL_2027: '1' }, '0.6.4', FESTIVAL_UNTIL), '1');
});

test('the festival belongs in 0.6.2 and later until its last prizes are out', () => {
  for (const version of ['0.6.2', '0.6.2-beta.1', '0.6.10', '0.7.0', '1.0.0']) assert.equal(festivalRequired(version, during), true, version);
  for (const version of ['0.6.1', '0.5.9', '0.6.1-rc.9']) assert.equal(festivalRequired(version, during), false, version);
  assert.equal(festivalRequired('0.6.2', FESTIVAL_UNTIL - 1), true);
  assert.equal(festivalRequired('0.6.2', FESTIVAL_UNTIL), false);
  const schedule = readFileSync(new URL('schedule.ts', festival), 'utf8');
  assert.equal(Date.parse(/\['ended', '([^']+)'\]/.exec(schedule)[1]), FESTIVAL_UNTIL);
});

test('settings an official build may not have are refused, and a build without the festival is allowed outside its time', () => {
  assert.throws(() => checkFestivalSettings({ VITE_OPENFILM_FESTIVAL_PREVIEW: '1' }, '0.6.1', during), /PREVIEW=1/);
  assert.throws(() => checkFestivalSettings({ OPENFILM_FESTIVAL_2027: '0' }, '0.6.2', during), /must have it/);
  checkFestivalSettings({ OPENFILM_FESTIVAL_2027: '0' }, '0.6.1', during);
  checkFestivalSettings({ OPENFILM_FESTIVAL_2027: '0' }, '0.6.3', FESTIVAL_UNTIL);
  checkFestivalSettings({ VITE_OPENFILM_FESTIVAL_PREVIEW: '0' }, '0.6.2', during);
});

test('the release command itself stops on the preview before it builds or looks at anything', () => {
  const result = spawnSync(process.execPath, [script, '--official', '--arch=arm64', '--platform=mac', '--unsigned'],
    { encoding: 'utf8', timeout: 15_000, env: { ...process.env, VITE_OPENFILM_FESTIVAL_PREVIEW: '1' } });
  assert.ifError(result.error);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /never an official build/);
});

test('the release checks the pages it built, and again those that go into the installer', () => {
  const text = readFileSync(script, 'utf8');
  const [built, staged] = [...text.matchAll(/checkFestivalPages\(/g)].map((m) => m.index);
  assert.ok(built > text.indexOf("'studio/ui/vite.config.ts'") && built < text.indexOf('/* 2. the stage */'));
  assert.ok(staged > text.indexOf("cpSync(productFile, join(stage, 'node_modules/openfilm/product.json'))") && staged < text.indexOf("require('electron-builder')"));
});

test('a page is told apart by what is in it: live, preview or none', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-festival-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  /* the festival's own module, built the three ways the settings can have it, as Vite builds the pages: minified,
     with what the settings leave out gone */
  const ui = fileURLToPath(new URL('../../', festival));
  const require = createRequire(new URL('../../../packages/openfilm/package.json', import.meta.url));
  const { build } = await import(pathToFileURL(require.resolve('vite')).href);
  const entry = join(dir, 'entry.ts');
  /* The retry button imports refreshFestival even in a build with the festival turned off. */
  writeFileSync(entry, `import { useFestival, showFestival, refreshFestival } from ${JSON.stringify(join(ui, 'components/festival/campaign.ts'))};
    import { request } from ${JSON.stringify(join(ui, 'components/festival/festival-client.ts'))};
    window.page = [useFestival, showFestival, refreshFestival, request, { festival: 1 }];`);
  const page = async (name, on, preview) => {
    await build({ root: dir, configFile: false, envFile: false, publicDir: false, logLevel: 'error',
      resolve: { alias: { '@': ui } },
      define: { 'import.meta.env.VITE_OPENFILM_FESTIVAL_2027': JSON.stringify(on), 'import.meta.env.VITE_OPENFILM_FESTIVAL_PREVIEW': JSON.stringify(preview) },
      build: { outDir: join(dir, name), emptyOutDir: false, rollupOptions: { input: entry } } });
    return join(dir, name);
  };
  const [live, off, preview] = [await page('live', '1', '0'), await page('off', '0', '0'), await page('preview', '1', '1')];
  /* the desktop's bridge beside a page without the festival */
  mkdirSync(join(off, 'assets'), { recursive: true });
  writeFileSync(join(off, 'assets/bridge.js'), 'const host={festivalStatus:()=>native.festivalStatus()};');
  assert.deepEqual([live, off, preview].map(festivalIn), ['live', 'none', 'preview']);
  checkFestivalPages({ Studio: live, 'The window': live }, '0.6.2', during);
  assert.throws(() => checkFestivalPages({ Studio: live, 'The window': off }, '0.6.2', during), /The window was built without the festival/);
  assert.throws(() => checkFestivalPages({ Studio: off }, '0.6.2', during), /Studio was built without/);
  checkFestivalPages({ Studio: off }, '0.6.1', during);
  checkFestivalPages({ Studio: off }, '0.6.4', FESTIVAL_UNTIL);
  assert.throws(() => checkFestivalPages({ Studio: preview }, '0.6.1', during), /preview/);
  assert.ok(readFileSync(new URL('sandbox.ts', festival), 'utf8').includes(PREVIEW));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bundlePackages, checkStudioIndex, packageLicenses, runtimePackages, verifyStudioNotices } from './third-party.mjs';
import { modelNotices, verifyPackageNotices } from './package-notices.mjs';
import { VISION_MODELS } from '../packages/openfilm/src/vision-models.mjs';
import { copyPackageInputs, installedPackages } from '../apps/desktop/scripts/desktop-notices.mjs';

const root = join(import.meta.dirname, '../packages/openfilm');
const license = readFileSync(join(root, 'LICENSE'), 'utf8');

test('model notices survive a deleted source file and track the selected face model', () => {
  const models = { ...VISION_MODELS };
  delete models['face-parse.onnx'];
  delete models['face-regions.tflite'];
  const old = modelNotices({ ...models, 'face-parse.onnx': { license: 'MIT' } }, []);
  const current = modelNotices({ ...models, 'face-regions.tflite': { license: 'Apache-2.0' } }, ['extra.txt']);
  for (const file of ['BiRefNet-LICENSE.txt', 'MODNet-LICENSE.txt', 'MediaPipe-LICENSE.txt', 'ViTMatte-MIT.txt']) {
    for (const required of [old, current]) assert.ok(required.includes('models/vision/licenses/' + file), file);
  }
  assert.ok(old.includes('models/vision/licenses/face-parsing-MIT.txt'));
  assert.ok(!current.includes('models/vision/licenses/face-parsing-MIT.txt'));
  assert.ok(current.includes('models/vision/licenses/extra.txt'));
  assert.throws(() => modelNotices({ 'unreviewed.onnx': { license: 'MIT' } }, []), /Review model notices/);
  assert.throws(() => modelNotices({ 'subject.onnx': { license: 'Apache-2.0' } }, []), /Review model license/);
});

test('the npm and ASAR checks reject missing and changed static notices', () => {
  const source = (file) => readFileSync(join(root, file.startsWith('plugins/') ? '../..' : '.', file));
  for (const target of ['plugins/sound/RNNOISE-LICENSE.txt', 'models/vision/licenses/BiRefNet-LICENSE.txt',
    'library/text/text/files/fonts/SmileySans-OFL.txt', 'src/native-grade/NOTICE.txt',
    'licenses/SOURCES.md', 'licenses/EDITOR_SOURCES.json']) {
    const verify = (bytes) => verifyPackageNotices((file) => file === target ? bytes : source(file));
    assert.throws(() => verify(null), { message: 'Missing notice ' + target });
    assert.throws(() => verify(Buffer.from('changed')), { message: 'Modified notice ' + target });
  }
});

test('the npm and ASAR checks enforce the reviewed package identity and dependency declarations', () => {
  const local = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const verify = (changes) => verifyPackageNotices((file) => {
    assert.equal(file, 'package.json');
    return Buffer.from(JSON.stringify({ ...local, ...changes }));
  });
  for (const change of [{ license: '' }, { name: 'other' }, { version: '0.0.0-test' }]) {
    assert.throws(() => verify(change), /identity and license/);
  }
  for (const change of [{ dependencies: {} }, { bundleDependencies: true }, { bundledDependencies: ['foo'] },
    { optionalDependencies: { foo: '*' } }, { peerDependencies: { bar: '*' } }]) {
    assert.throws(() => verify(change), /dependency declarations/);
  }
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-notices-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  function pkg(path, name, props = {}, files = {}) {
    const at = join(dir, path);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'package.json'), JSON.stringify({ name, version: '1.0.0', license: 'MIT', ...props }));
    for (const [file, body] of Object.entries(files)) writeFileSync(join(at, file), body);
    return at;
  }
  return { dir, pkg };
}

test('the index distinguishes bundled code from npm dependencies even when they share license texts', (t) => {
  const { pkg } = fixture(t);
  const deps = ['a', 'b', 'c'].map(id => pkg(id, id, {}, { LICENSE: license }));
  const runtime = new Set(['b@1.0.0', 'c@1.0.0']);
  const bundle = new Set(['a@1.0.0', 'b@1.0.0']);
  const index = packageLicenses(root, deps, { runtime, bundle }).split('--- sha256:')[0];
  checkStudioIndex(index, runtime);
  assert.match(index, /Included in: UI bundle, npm dependency/);
  assert.throws(() => checkStudioIndex(index.replace('UI bundle, npm dependency', 'UI bundle'), runtime), /scope/);
  assert.throws(() => checkStudioIndex(index.replace('a-1.0.0.tgz', 'a-latest.tgz'), runtime), /Invalid package/);
  const missing = index.slice(0, index.indexOf('c@1.0.0'));
  assert.throws(() => checkStudioIndex(missing, runtime), /count/);
  assert.throws(() => checkStudioIndex(missing.replace('index (3)', 'index (2)'), runtime), /Missing runtime/);
});

test('bundled scoped modules, CommonJS proxies and CSS font assets all receive their license', (t) => {
  const { dir, pkg } = fixture(t);
  pkg('node_modules/@vendor/font', '@vendor/font', {}, { LICENSE: license });
  const name = pkg('node_modules/pkg', 'pkg', {}, { 'License.md': license, NOTICE: 'Original project acknowledgements. '.repeat(3) });
  const deps = bundlePackages(dir, {
    font: { type: 'asset', originalFileNames: ['node_modules/@vendor/font/inter.woff2'] },
    code: { type: 'chunk', modules: { ['\0' + join(name, 'index.js') + '?commonjs-proxy']: {}, 'src/editor.ts': {} } },
  });
  assert.equal(deps.size, 2);
  const result = packageLicenses(root, deps);
  assert.match(result, /@vendor\/font@1\.0\.0/);
  assert.match(result, /Original project acknowledgements/);
  assert.equal(result.split('OpenFilm contributors').length, 2);
  assert.equal(result, packageLicenses(root, [...deps].reverse()));
  assert.throws(() => verifyStudioNotices(result.replace('OpenFilm contributors', 'changed')), /Corrupt license/);
  assert.throws(() => verifyStudioNotices(result.split('--- sha256:')[0]), /Missing indexed license/);
});

test('an included module absent from emitted maps still contributes its third-party license file', t => {
  const { dir, pkg } = fixture(t);
  const only = pkg('node_modules/reexport', 'reexport', {}, {
    LICENSE: license, 'THIRD_PARTY_LICENSES.md': 'Upstream terms for the components this module re-exports. '.repeat(2),
  });
  const deps = bundlePackages(dir, {}, [join(only, 'model.js')]);
  const result = packageLicenses(root, deps);
  assert.match(result, /reexport@1\.0\.0/);
  assert.match(result, /THIRD_PARTY_LICENSES\.md  sha256:/);
  assert.match(result, /Upstream terms for the components/);
});

test('the desktop uses the BSD option only for the reviewed Forge release and license expression', t => {
  const { pkg } = fixture(t);
  const terms = '(BSD-3-Clause OR GPL-2.0)';
  const check = (version, expression) => packageLicenses(root, [
    pkg(version + expression.length, 'node-forge', { version, license: expression }, { LICENSE: license }),
  ]);
  assert.match(check('1.5.0', terms), /node-forge@1\.5\.0 \| BSD-3-Clause/);
  assert.throws(() => check('1.5.1', terms), /Review license/);
  assert.throws(() => check('1.5.0', 'GPL-2.0'), /Review license/);
});

test('missing terms, truncated text, unknown license and unreviewed copyleft change fail the build', (t) => {
  const { pkg } = fixture(t);
  const check = (name, props, files) => packageLicenses(root, [pkg(name, name, props, files)]);
  assert.throws(() => check('missing', {}, { 'NOTICE.txt': license }), /Missing license/);
  assert.throws(() => check('broken', {}, { LICENSE: 'MIT' }), /Empty license/);
  assert.throws(() => check('private', { license: 'UNLICENSED' }, { LICENSE: license }), /Review license/);
  assert.throws(() => check('@blocknote/core', { license: 'MPL-2.0' }, { LICENSE: license }), /Review license/);
});

test('CLI dependency traversal and desktop npm staging cover nested versions and skip dev-only CLI packages', (t) => {
  const { dir, pkg } = fixture(t);
  pkg('.', 'app', { dependencies: { '@scope/a': '*' } });
  pkg('node_modules/@scope/a', '@scope/a', { dependencies: { b: '*' } });
  pkg('node_modules/@scope/a/node_modules/b', 'b', { version: '2.0.0' });
  pkg('node_modules/b', 'b');
  pkg('node_modules/openfilm', 'openfilm');
  assert.equal(runtimePackages(dir).size, 2);
  assert.equal(installedPackages(join(dir, 'node_modules')).length, 3);
});

test('the CLI runtime tree has terms, including ONNX and Playwright notices', () => {
  const result = packageLicenses(root, runtimePackages(root));
  for (const marker of ['onnxruntime-web@', 'Microsoft Corporation', 'THIRD PARTY SOFTWARE NOTICES',
    'playwright-core@', 'utilsBundle.js.LICENSE', '@mediapipe/tasks-vision@', 'Apache License']) {
    assert.ok(result.includes(marker), marker);
  }
});

test('a desktop release keeps the running editor and excludes its stale chunks and notices', (t) => {
  const { dir, pkg } = fixture(t);
  const source = pkg('checkout', 'openfilm');
  const target = join(dir, 'release', 'package');
  const live = join(source, 'studio/ui/dist');
  const fresh = join(target, 'studio/ui/dist');
  mkdirSync(live, { recursive: true });
  mkdirSync(fresh, { recursive: true });
  writeFileSync(join(live, 'old.js'), 'lazy chunk');
  writeFileSync(join(live, 'index.html'), 'live');
  writeFileSync(join(fresh, 'index.html'), 'built');
  writeFileSync(join(fresh, 'THIRD_PARTY_LICENSES.txt'), 'release notices');
  copyPackageInputs(source, target, [
    { path: 'package.json' }, { path: 'studio/ui/dist/old.js' }, { path: 'studio\\ui\\dist\\index.html' },
  ]);
  assert.equal(readFileSync(join(live, 'old.js'), 'utf8'), 'lazy chunk');
  assert.equal(readFileSync(join(live, 'index.html'), 'utf8'), 'live');
  assert.equal(readFileSync(join(fresh, 'index.html'), 'utf8'), 'built');
  assert.ok(!existsSync(join(fresh, 'old.js')));
  assert.deepEqual(readFileSync(join(target, 'package.json')), readFileSync(join(source, 'package.json')));
  assert.throws(() => copyPackageInputs(source, target, [{ path: '../unexpected' }]), /Unexpected package path/);
  const read = file => file === 'studio/ui/dist/THIRD_PARTY_LICENSES.txt'
    ? Buffer.from('stale notices') : readFileSync(join(root, file.startsWith('plugins/') ? '../..' : '.', file));
  assert.throws(() => verifyPackageNotices(read, fresh), /Modified notice studio\/ui\/dist\/THIRD_PARTY_LICENSES/);
});

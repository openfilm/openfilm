import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { packageNoticePaths } from '../../../scripts/package-notices.mjs';
import { noticesFile } from '../../../scripts/third-party.mjs';
import { desktopArchive } from './desktop-notices.mjs';
import { verifyInstallerLicenses } from './installer-licenses.mjs';
import { shellInfo } from './media-notices.mjs';

const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('electron-builder'));
const { getPath7za } = builder('app-builder-lib/out/toolsets/7zip');
const { createPackageWithOptions } = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
const name = 'OpenFilm Preview';
const sourceFiles = ['EDITOR_SOURCES.json', 'SOURCES.md', 'SOURCE-MANIFEST.json', 'MEDIA-SOURCES.md'];

async function fixture(t, prefix, platform, arch, unpackDir = join('node_modules', 'openfilm')) {
  const dir = mkdtempSync(join(tmpdir(), 'of-notice-files-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const resources = join(dir, prefix);
  const { directory, folder } = shellInfo(platform, arch);
  const browser = `runtime/ms-playwright/${directory}/${folder}`;
  const programs = ['runtime/node/node', `${browser}/chrome-headless-shell`];
  const media = [];
  if (platform !== 'win32' || arch !== 'arm64') {
    programs.push('runtime/ffmpeg/ffmpeg', 'runtime/ffmpeg/ffprobe');
    media.push('runtime/ffmpeg/SOURCE', 'runtime/ffmpeg/LICENSE');
    if (platform === 'win32') media.push('runtime/ffmpeg/README');
  }
  const binaries = programs.map(file => platform === 'win32' ? file + '.exe' : file);
  if (platform === 'win32') {
    for (const kind of ['preview', 'grade', 'compose']) {
      binaries.push(`app.asar.unpacked/node_modules/openfilm/src/native-${kind}/openfilm-${kind}.exe`);
    }
  }
  for (const file of [
    'licenses/LICENSE.OpenFilm.txt', 'licenses/LICENSE.electron.txt', 'licenses/LICENSES.chromium.html', 'licenses/ELECTRON-SOURCE.txt',
    'licenses/THIRD_PARTY_NOTICES.md', 'licenses/THIRD_PARTY_LICENSES.txt', 'licenses/STUDIO_LICENSES.txt', 'licenses/DESKTOP_DEPENDENCIES.txt',
    ...sourceFiles.map(file => 'licenses/' + file), ...binaries, ...media,
    'runtime/node/LICENSE', 'runtime/ms-playwright/SOURCE', `${browser}/ABOUT`, `${browser}/LICENSE.headless_shell`,
  ]) {
    const path = join(resources, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `original ${file}`);
  }
  const source = join(dir, 'stage');
  for (const file of [...packageNoticePaths().map(path => 'node_modules/openfilm/' + path), 'shell/dist/' + noticesFile]) {
    const path = join(source, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'original ' + file);
  }
  await createPackageWithOptions(source, join(resources, 'app.asar'), { unpackDir });
  return { dir, resources, browser, binaries };
}

for (const [extension, prefix, platform, arch] of [
  ['7z', 'resources', 'win32', 'x64'],
  ['7z', 'resources', 'win32', 'arm64'],
  ['zip', `${name}.app/Contents/Resources`, 'darwin', 'arm64'],
]) {
  test(`the ${extension} download for ${arch} preserves notices, ASAR and target binaries`, async (t) => {
    const { dir, resources, browser, binaries } = await fixture(t, prefix, platform, arch);
    const file = join(dir, `test.${extension}`);
    execFileSync(await getPath7za(), ['a', file, prefix], { cwd: dir });
    const verify = () => verifyInstallerLicenses(file, resources, name, arch);
    await verify();
    for (const path of [...binaries, 'app.asar', `${browser}/LICENSE.headless_shell`]) {
      // Equal lengths distinguish content hashing from a size check.
      const original = readFileSync(join(resources, path));
      const changed = Buffer.from(original);
      changed[changed.length - 1] ^= 1;
      writeFileSync(join(resources, path), changed);
      await assert.rejects(verify(), error => error.message.endsWith(path));
      writeFileSync(join(resources, path), original);
    }
    for (const notice of [...sourceFiles, 'DESKTOP_DEPENDENCIES.txt']) {
      const path = join(resources, 'licenses', notice);
      rmSync(path);
      await assert.rejects(verify(), error => error.message.endsWith(notice));
      writeFileSync(path, `original licenses/${notice}`);
    }
    if (platform === 'win32' && arch === 'arm64') {
      await assert.rejects(verifyInstallerLicenses(file, resources, name, 'x64'), /runtime\/ffmpeg/);
    }
  });
}

test('standalone 7za can verify the 7z embedded in a Windows executable, including its native programs', async t => {
  const { dir, resources } = await fixture(t, 'resources', 'win32', 'x64');
  const archive = join(dir, 'app.7z'), setup = join(dir, 'setup.exe');
  execFileSync(await getPath7za(), ['a', archive, 'resources'], { cwd: dir });
  writeFileSync(setup, Buffer.concat([Buffer.alloc(1024), readFileSync(archive), Buffer.alloc(32)]));
  await verifyInstallerLicenses(setup, resources, name, 'x64');
  const helper = 'app.asar.unpacked/node_modules/openfilm/src/native-grade/openfilm-grade.exe';
  writeFileSync(join(resources, helper), 'changed');
  await assert.rejects(verifyInstallerLicenses(setup, resources, name, 'x64'), error => error.message.endsWith(helper));
});

test('embedded notices need no external copies', async t => {
  const { dir, resources } = await fixture(t, 'resources', 'win32', 'x64', null);
  const file = join(dir, 'embedded.7z');
  execFileSync(await getPath7za(), ['a', file, 'resources'], { cwd: dir });
  await verifyInstallerLicenses(file, resources, name, 'x64');
});

test('desktop notices can be read by their listed paths inside and outside app.asar', async t => {
  const { resources } = await fixture(t, 'resources', 'win32', 'x64', join('node_modules', 'openfilm', 'plugins'));
  const archive = desktopArchive(resources);
  const entries = archive.entries();
  for (const file of ['node_modules/openfilm/LICENSE', 'node_modules/openfilm/plugins/sound/RNNOISE-LICENSE.txt', 'shell/dist/' + noticesFile]) {
    assert.ok(entries.includes(file), file);
    assert.equal(Boolean(archive.stat(file).unpacked), file.includes('/plugins/'));
    assert.equal(archive.read(file).toString(), 'original ' + file);
  }
});

test('a mixed ASAR must keep the exact external notice in the download', async t => {
  const { dir, resources } = await fixture(t, 'resources', 'win32', 'x64', join('node_modules', 'openfilm', 'plugins'));
  const program = await getPath7za();
  const notice = 'app.asar.unpacked/node_modules/openfilm/plugins/sound/RNNOISE-LICENSE.txt';
  const path = join(resources, notice);
  const original = readFileSync(path);
  for (const kind of ['intact', 'missing', 'changed']) {
    const file = join(dir, kind + '.7z');
    if (kind === 'missing') rmSync(path);
    if (kind === 'changed') writeFileSync(path, Buffer.alloc(original.length, 65));
    execFileSync(program, ['a', file, 'resources'], { cwd: dir });
    writeFileSync(path, original);
    const checked = verifyInstallerLicenses(file, resources, name, 'x64');
    if (kind === 'intact') await checked;
    else await assert.rejects(checked, error => error.message.endsWith(notice));
  }
});

test('missing Windows programs in both locations or only the installer must fail', async (t) => {
  const { dir, resources, binaries } = await fixture(t, 'resources', 'win32', 'x64');
  const program = await getPath7za();
  for (const path of binaries) {
    rmSync(join(resources, path));
    const file = join(dir, `without-${binaries.indexOf(path)}.7z`);
    execFileSync(program, ['a', file, 'resources'], { cwd: dir });
    await assert.rejects(verifyInstallerLicenses(file, resources, name, 'x64'), error => error.message.endsWith(path));
    writeFileSync(join(resources, path), `original ${path}`);
    await assert.rejects(verifyInstallerLicenses(file, resources, name, 'x64'), error => error.message.endsWith(path));
  }
});

test('a DEB must preserve both MIT metadata and notices', {
  skip: process.platform === 'win32' || !!spawnSync('ar', ['--version']).error,
}, async (t) => {
  const { dir, resources } = await fixture(t, `opt/${name}/resources`, 'linux', 'x64');
  const opts = { cwd: dir, env: { ...process.env, COPYFILE_DISABLE: '1' } };
  writeFileSync(join(dir, 'debian-binary'), '2.0\n');
  execFileSync('tar', ['-czf', 'data.tar.gz', './opt'], opts);
  for (const license of ['MIT', 'UNLICENSED']) {
    const file = join(dir, license + '.deb');
    writeFileSync(join(dir, 'control'), `Package: openfilm\nLicense: ${license}\n`);
    execFileSync('tar', ['-czf', 'control.tar.gz', './control'], opts);
    execFileSync('ar', ['-qcS', file, 'debian-binary', 'control.tar.gz', 'data.tar.gz'], opts);
    const checked = verifyInstallerLicenses(file, resources, name, 'x64');
    if (license === 'MIT') await checked;
    else await assert.rejects(checked, /must declare MIT/);
  }
});

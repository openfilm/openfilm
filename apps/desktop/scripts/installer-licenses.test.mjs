import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { verifyInstallerLicenses } from './installer-licenses.mjs';
import { shellInfo } from './media-notices.mjs';

const require = createRequire(import.meta.url);
const { getPath7za } = createRequire(require.resolve('electron-builder'))('app-builder-lib/out/toolsets/7zip');
const name = 'OpenFilm Preview';
const sourceFiles = ['EDITOR_SOURCES.json', 'SOURCES.md', 'SOURCE-MANIFEST.json', 'MEDIA-SOURCES.md'];

function fixture(t, prefix, platform, arch) {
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
  for (const file of [
    'app.asar', 'licenses/LICENSE.OpenFilm.txt', 'licenses/LICENSE.electron.txt', 'licenses/LICENSES.chromium.html', 'licenses/ELECTRON-SOURCE.txt',
    'licenses/THIRD_PARTY_NOTICES.md', 'licenses/THIRD_PARTY_LICENSES.txt', 'licenses/STUDIO_LICENSES.txt', 'licenses/DESKTOP_DEPENDENCIES.txt',
    ...sourceFiles.map(file => 'licenses/' + file), ...binaries, ...media,
    'runtime/node/LICENSE', 'runtime/ms-playwright/SOURCE', `${browser}/ABOUT`, `${browser}/LICENSE.headless_shell`,
  ]) {
    const path = join(resources, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `original ${file}`);
  }
  return { dir, resources, browser, binaries };
}

for (const [extension, prefix, platform, arch] of [
  ['7z', 'resources', 'win32', 'x64'],
  ['7z', 'resources', 'win32', 'arm64'],
  ['zip', `${name}.app/Contents/Resources`, 'darwin', 'arm64'],
]) {
  test(`the ${extension} download for ${arch} preserves notices, ASAR and target binaries`, async (t) => {
    const { dir, resources, browser, binaries } = fixture(t, prefix, platform, arch);
    const file = join(dir, `test.${extension}`);
    execFileSync(await getPath7za(), ['a', file, prefix], { cwd: dir });
    const verify = () => verifyInstallerLicenses(file, resources, name, arch);
    await verify();
    for (const path of [...binaries, 'app.asar', `${browser}/LICENSE.headless_shell`]) {
      // Equal lengths distinguish content hashing from a size check.
      writeFileSync(join(resources, path), `tampered ${path}`);
      await assert.rejects(verify(), error => error.message.endsWith(path));
      writeFileSync(join(resources, path), `original ${path}`);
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

test('missing browser or media tools in both locations must still fail', async (t) => {
  const { dir, resources, binaries } = fixture(t, 'resources', 'win32', 'x64');
  const program = await getPath7za();
  for (const path of binaries) {
    rmSync(join(resources, path));
    const file = join(dir, `without-${binaries.indexOf(path)}.7z`);
    execFileSync(program, ['a', file, 'resources'], { cwd: dir });
    await assert.rejects(verifyInstallerLicenses(file, resources, name, 'x64'), error => error.message.endsWith(path));
    writeFileSync(join(resources, path), `original ${path}`);
  }
});

test('a DEB must preserve both MIT metadata and notices', {
  skip: process.platform === 'win32' || !!spawnSync('ar', ['--version']).error,
}, async (t) => {
  const { dir, resources } = fixture(t, `opt/${name}/resources`, 'linux', 'x64');
  const opts = { cwd: dir, env: { ...process.env, COPYFILE_DISABLE: '1' } };
  writeFileSync(join(dir, 'debian-binary'), '2.0\n');
  execFileSync('tar', ['-czf', 'data.tar.gz', './opt'], opts);
  for (const license of ['MIT', 'UNLICENSED']) {
    const file = join(dir, license + '.deb');
    writeFileSync(join(dir, 'control'), `Package: openfilm\nLicense: ${license}\n`);
    execFileSync('tar', ['-czf', 'control.tar.gz', './control'], opts);
    execFileSync('ar', ['-qc', file, 'debian-binary', 'control.tar.gz', 'data.tar.gz'], opts);
    const checked = verifyInstallerLicenses(file, resources, name, 'x64');
    if (license === 'MIT') await checked;
    else await assert.rejects(checked, /must declare MIT/);
  }
});

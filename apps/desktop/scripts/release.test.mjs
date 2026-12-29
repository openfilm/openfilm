import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInstallResult } from '../src/install-log.mjs';
import { PACKAGE_FILTER, writePackageRecord } from './installer-files.mjs';

test('the Windows installer keeps the videos under node_modules', () => {
  /* release.mjs builds as it is run, so its setting is read as written */
  const script = readFileSync(new URL('./release.mjs', import.meta.url), 'utf8');
  assert.match(script, /nsis: \{[^}]*preCompressedFileExtensions: null/s);
});

test('Linux packaging configures deb, AppImage, desktop metadata, and disables unsupported ELF ASAR integrity', () => {
  const script = readFileSync(new URL('./release.mjs', import.meta.url), 'utf8');
  assert.match(script, /supportedLinuxTargets = \['deb', 'AppImage'\]/);
  assert.match(script, /linuxTargets = .*? : supportedLinuxTargets/);
  assert.match(script, /toolsets: \{ appimage: '1\.0\.3' \}/);
  assert.match(script, /linux: \{[^}]*syncDesktopName: true/s);
  assert.match(script, /deb: \{[^}]*packageName: executableName[^}]*libgtk-3-0t64 \| libgtk-3-0/s);
  assert.match(script, /appImage: \{[^}]*artifactName:/s);
  assert.match(script, /enableEmbeddedAsarIntegrityValidation: !linux/);
});

test('official releases reject unverified targets before checking sources or building', () => {
  const script = fileURLToPath(new URL('./release.mjs', import.meta.url));
  for (const options of [['--platform=linux', '--target=deb,rpm'], ['--platform=linux', '--target=deb', '--target=tar.gz'],
    ['--platform=win', '--target=deb']]) {
    const result = spawnSync(process.execPath, [script, '--arch=x64', '--official', ...options], { encoding: 'utf8', timeout: 15_000 });
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--official only accepts --target/);
  }
});

test('a Windows update replaces the program and keeps everything else in its folder, and one that fails changes nothing', {
  skip: process.platform !== 'win32', timeout: 900_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-windows-upgrade-'));
  const name = `openfilm-fixture-${randomUUID()}`;
  /* a folder name with a space and non-ASCII characters, as many people's are */
  const install = join(scratch, 'Installed app 安装');
  const alone = join(scratch, 'App alone');
  const bootstrap = join(scratch, 'builder');
  const require = createRequire(import.meta.url);
  const builder = require('electron-builder');
  const run = (exe, args) => {
    const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, timeout: 90_000 });
    assert.ifError(result.error);
    return result.status;
  };
  /* the installed uninstaller, run as electron-builder runs it: from a copy, so it can remove itself, and waited for */
  const uninstall = async (folder) => {
    const copy = join(scratch, 'uninstall.exe');
    await copyFile(join(folder, `Uninstall ${name}.exe`), copy);
    return run(copy, ['/S', `_?=${folder}`]);
  };
  const put = async (file, text) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  /* an app laid out as OpenFilm's is; `ours`: with OpenFilm's installer script, else electron-builder's own, whose
     uninstaller deletes the whole folder (OpenFilm 0.4.0 and earlier); `count`: the files its record says it has, as
     release.mjs's afterPack writes it (a prepackaged build runs no afterPack) */
  const build = async (version, ours, count) => {
    const app = join(scratch, `app-${version}`);
    const output = join(scratch, `out-${version}`);
    await put(join(app, `${name}.exe`), version);
    for (const file of ['ffmpeg.dll', 'locales/en-US.pak', 'resources/app.asar', 'resources/app.asar.unpacked/node_modules/openfilm/package.json',
      'resources/runtime/ffmpeg/ffmpeg.exe', 'resources/runtime/node/node.exe', `resources/runtime/ms-playwright/browser-${version}/headless.exe`]) {
      await put(join(app, file), 'bundled');
    }
    /* an ARM program, as pi-tui's prebuilds are: packed as release.mjs packs, the installer unpacks it (0.5.4's left
       it out and stopped every installation, "15422/15425") */
    const arm = join(app, 'resources/app.asar.unpacked/node_modules/native/win32-platform.dll');
    await mkdir(dirname(arm), { recursive: true });
    await copyFile(armProgram(), arm);
    if (ours) writePackageRecord(app, count);
    await put(join(bootstrap, 'package.json'), JSON.stringify({ name, version, author: 'OpenFilm', description: 'Installer test' }));
    const paths = await builder.build({
      projectDir: bootstrap, prepackaged: app, publish: 'never', win: ['nsis'], x64: true,
      config: {
        appId: `dev.openfilm.${name}`, productName: name, electronVersion: require('electron/package.json').version,
        directories: { output, buildResources: bootstrap }, win: { signAndEditExecutable: false },
        nsis: {
          ...(ours ? { include: fileURLToPath(new URL('../build/installer.nsh', import.meta.url)) } : {}),
          oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
          createDesktopShortcut: false, createStartMenuShortcut: false, deleteAppDataOnUninstall: false,
        },
      },
    });
    return paths.find(path => path.endsWith('.exe'));
  };
  /* what a person keeps in the folder the app is installed in: a project, a file of their own, and files inside
     the folders the app shares with them */
  const kept = {
    'My project/film.html': 'user work',
    'My project/.openfilm/history/original': 'version history',
    'notes.txt': 'personal',
    'resources/footage.mp4': 'footage',
    'resources/runtime/User project/film.html': 'more user work',
  };
  const keptAll = async () => {
    for (const [file, text] of Object.entries(kept)) assert.equal(await readFile(join(install, file), 'utf8'), text, file);
  };
  const browser = (version, folder = install) => join(folder, 'resources', 'runtime', 'ms-playwright', `browser-${version}`);
  const installed = (folder = install) => readFile(join(folder, `${name}.exe`), 'utf8');
  const programGone = (folder) => {
    for (const gone of [`${name}.exe`, `Uninstall ${name}.exe`, 'ffmpeg.dll', 'locales', 'resources/app.asar', 'resources/app.asar.unpacked',
      'resources/runtime/ffmpeg', 'resources/runtime/ms-playwright', 'resources/runtime/node', 'resources/package-files.txt']) {
      assert.equal(existsSync(join(folder, gone)), false, gone);
    }
  };
  /* what an installation works in, beside the program, is gone once it is over, whether it installed or not */
  const nothingLeft = (folder = install) => {
    for (const work of ['.openfilm-update', '.openfilm-previous']) assert.equal(existsSync(join(folder, work)), false, work);
  };
  /* the installer's log, in the app's data folder (src/install-log.mjs reads it at launch) */
  const dataDir = join(process.env.APPDATA ?? scratch, name);
  const log = async () => {
    const bytes = await readFile(join(dataDir, 'logs', 'install.log'));
    return bytes.subarray(2).toString('utf16le');
  };
  /* a program that holds a folder of the installed version, as a tool the app started may (its current folder) */
  const hold = async (folder) => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: folder, stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    return async () => {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await exited;
    };
  };
  const filter = process.env.ELECTRON_BUILDER_7Z_FILTER;
  process.env.ELECTRON_BUILDER_7Z_FILTER = PACKAGE_FILTER;
  try {
    const legacy = await build('1.0.0', false);
    const update = await build('1.0.1', true);
    const next = await build('1.0.2', true);
    /* a package whose files do not match its record, as when a security program holds some back */
    const short = await build('1.0.3', true, 999);
    assert.equal(run(legacy, ['/S', `/D=${install}`]), 0);
    for (const [file, text] of Object.entries(kept)) await put(join(install, file), text);

    /* over a version whose own uninstaller deletes the whole folder: no question, nothing lost */
    assert.equal(run(update, ['/S']), 0);
    assert.equal(await installed(), '1.0.1');
    await keptAll();
    /* the previous version's program files went, they are not left under the new ones */
    assert.equal(existsSync(browser('1.0.0')), false);
    assert.equal(existsSync(browser('1.0.1')), true);
    nothingLeft();
    assert.deepEqual(readInstallResult(dataDir), { at: readInstallResult(dataDir)?.at, version: '1.0.1', ok: true, reason: null });

    /* over a version that has this uninstaller */
    assert.equal(run(update, ['/S']), 0);
    assert.equal(await installed(), '1.0.1');
    await keptAll();
    nothingLeft();

    /* a folder of the installed version in use: the update stops, and the version installed is whole and as it was */
    const release = await hold(join(install, 'resources', 'runtime', 'node'));
    try {
      assert.equal(run(next, ['/S']), 2);
    } finally {
      await release();
    }
    assert.equal(await installed(), '1.0.1');
    assert.equal(existsSync(browser('1.0.1')), true);
    assert.equal(existsSync(browser('1.0.2')), false);
    assert.equal(existsSync(join(install, `Uninstall ${name}.exe`)), true);
    await keptAll();
    nothingLeft();
    assert.deepEqual([readInstallResult(dataDir)?.version, readInstallResult(dataDir)?.ok, readInstallResult(dataDir)?.reason], ['1.0.2', false, 'busy']);

    /* an installation cut short after it set the installed version aside: the next one puts it back first, and when
       that one cannot install (a package with files missing), the version that was installed is there as it was */
    await mkdir(join(install, '.openfilm-previous', 'resources', 'runtime'), { recursive: true });
    await rename(join(install, `${name}.exe`), join(install, '.openfilm-previous', `${name}.exe`));
    await rename(join(install, 'resources', 'runtime', 'ms-playwright'), join(install, '.openfilm-previous', 'resources', 'runtime', 'ms-playwright'));
    await put(join(install, `${name}.exe`), 'half of a newer version');
    assert.equal(run(short, ['/S']), 2);
    assert.equal(await installed(), '1.0.1');
    assert.equal(existsSync(browser('1.0.1')), true);
    await keptAll();
    nothingLeft();
    assert.match(await log(), /1\.0\.3  an earlier installation stopped halfway/);
    assert.deepEqual([readInstallResult(dataDir)?.version, readInstallResult(dataDir)?.reason], ['1.0.3', 'unpack']);

    /* one cut short while it deleted the version it replaced: the rest of that is deleted, never put back */
    await put(join(install, '.openfilm-previous', 'replaced'), '1.0.1');
    await put(join(install, '.openfilm-previous', `${name}.exe`), 'replaced version');
    assert.equal(run(next, ['/S']), 0);
    assert.equal(await installed(), '1.0.2');
    assert.equal(existsSync(browser('1.0.1')), false);
    assert.equal(existsSync(browser('1.0.2')), true);
    await keptAll();
    nothingLeft();
    assert.equal(readInstallResult(dataDir)?.ok, true);

    /* uninstalling removes the program and leaves the folder with what the person keeps in it */
    assert.equal(await uninstall(install), 0);
    programGone(install);
    await keptAll();

    /* a folder with nothing but the program goes with it, when it is uninstalled or when it is installed elsewhere:
       the installation in the other folder is removed once the new one is in place, and what the person keeps stays */
    assert.equal(run(next, ['/S', `/D=${alone}`]), 0);
    assert.equal(await installed(alone), '1.0.2');
    assert.equal(run(next, ['/S', `/D=${install}`]), 0);
    assert.equal(await installed(), '1.0.2');
    await keptAll();
    nothingLeft();
    programGone(alone);
    assert.equal(await uninstall(install), 0);
    programGone(install);
    await keptAll();
    assert.equal(run(next, ['/S', `/D=${alone}`]), 0);
    assert.equal(await uninstall(alone), 0);
    assert.equal(existsSync(alone), false);
  } finally {
    if (filter === undefined) delete process.env.ELECTRON_BUILDER_7Z_FILTER;
    else process.env.ELECTRON_BUILDER_7Z_FILTER = filter;
    for (const folder of [install, alone]) {
      if (existsSync(join(folder, `Uninstall ${name}.exe`))) await uninstall(folder).catch(() => {});
    }
    /* the copy of itself an installer keeps for the updater, and the installer's log */
    if (process.env.LOCALAPPDATA) await rm(join(process.env.LOCALAPPDATA, `${name}-updater`), { recursive: true, force: true });
    if (process.env.APPDATA) await rm(dataDir, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  }
});

/** pi-tui's Windows ARM prebuild, one of the three files 0.5.4's installer could not unpack (a dependency of pi-coding-agent) */
function armProgram() {
  const agent = realpathSync(fileURLToPath(new URL('../node_modules/@earendil-works/pi-coding-agent', import.meta.url)));
  return join(agent, '..', 'pi-tui', 'native', 'win32', 'prebuilds', 'win32-arm64', 'win32-platform.node');
}

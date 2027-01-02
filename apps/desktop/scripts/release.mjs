/**
 * Build the app people install: `pnpm --filter @openfilm/desktop release` (`--arch=x64` for Intel Macs, default this
 * machine's; `--unsigned` for a local try; `--platform=win --arch=x64|arm64` for the Windows installer;
 * `--platform=linux --arch=x64 [--target=deb,AppImage]` for Linux `.deb` and `.AppImage` packages, default on
 * Linux; `--official` for the project's own build; `--preview` for "OpenFilm Preview", an app of its own to try a
 * build in).
 *
 * Which build it is comes from the `openfilm` package's product files: a build of this source uses product.json,
 * empty in the repository (no update feed: the app never looks for updates); `--official` uses product.official.json
 * (the update feed under its `desktop.updates`).
 *
 *   1. the window's page (shell/: Studio's editor with the chat beside it) and Studio's editor on its own (the
 *      `openfilm` package's UI) are built (the chat's `@openfilm/shared` is bundled into the page);
 *   2. a stage folder gets the app's own files and a plain npm install of what it needs at run time: the `openfilm`
 *      package as `npm pack` makes it (what npm would publish), the agents' ACP adapters
 *      and the updater. Optional dependencies are left out: the adapters would bring the makers' own Claude Code and
 *      Codex programs (200–330 MB each), and the app uses the person's own installation instead (src/agents.mjs).
 *      The staged `openfilm` package gets the build's product.json;
 *   2b. the programs the app needs that are not node modules, for the platform and chip built for, in the app's
 *      resources (runtime/; src/main.mjs puts them to use): ffmpeg and ffprobe with their license (src/ffmpeg-runtime.mjs),
 *      the headless browser Studio and `openfilm` draw pages in (Playwright's, the revision the staged
 *      playwright-core takes), and the Node the app's own Node programs run on (scripts/bundled-node.mjs,
 *      src/node-runtime.mjs), plus the camera and Metal helpers on macOS. Bundling these programs avoids a
 *      download on first start over a slow or blocked connection.
 *   3. electron-builder makes the .dmg (to download) and the .zip (for updates), with Electron's RunAsNode fuse off
 *      (no program on the computer can run code as OpenFilm, so none can use what the person let OpenFilm use: the
 *      microphone, the camera), signed with the Developer ID
 *      OPENFILM_SIGN_IDENTITY ("Name (TEAMID)") and notarized (APPLE_TEAM_ID, the `openfilm-notary` keychain profile or
 *      OPENFILM_NOTARY_PROFILE), with the update feed written in (none without one). Without OPENFILM_SIGN_IDENTITY
 *      and APPLE_TEAM_ID the build is unsigned, as with --unsigned.
 *
 *   4. the .dmg is signed and notarized too, so the download itself opens without a warning.
 *
 * Windows: an NSIS installer (OpenFilm-Setup-<version>-<arch>.exe, per user, no admin) and its feed (latest.yml). It is
 * built on this Mac: the program's icon and version are written into OpenFilm.exe with resedit (rcedit would need
 * wine). Not code-signed yet (no Windows certificate): SmartScreen asks once, "More info" → "Run anyway".
 * Installing, updating and uninstalling remove the program's own files only (build/installer.nsh): whatever else is
 * in the installation folder stays.
 *
 * Output: .release/<arch>/out (git-ignored). Nothing is uploaded: official builds are published by the project's
 * release pipeline.
 */
import { execFileSync } from 'node:child_process';
import { accessSync, constants, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkSources } from './check-media-sources.mjs';
import { checkEditorSources } from '../../../scripts/check-editor-sources.mjs';
import { copyPackageInputs, verifyDesktopNotices, writeDesktopNotices } from './desktop-notices.mjs';
import { checkFestivalPages, checkFestivalSettings } from './festival-build.mjs';
import { prepareMediaNotices, verifyBrowserRelease, verifyFfmpegRelease, verifyMediaNotices } from './media-notices.mjs';
import { modelWeights } from '../../../scripts/model-weights.mjs';
import { checkSignedNode, fetchNode, nodeEntitlements, nodeSignedByItsMakers } from './bundled-node.mjs';
import { PACKAGE_FILTER, PACKAGE_RECORD, WINDOWS_DEPENDENCY_EXCLUDE, WINDOWS_ONLY_EXCLUDE, addShaderCompiler, countPackageFiles, programFiles, undecodableFiles, unlistedProgramFiles, verifyWindowsPrograms, writePackageRecord } from './installer-files.mjs';
import { NODE_ENTRIES, nodeProgramFiles, unpackPatterns } from './node-programs.mjs';
import { lockedOverrides, versionsOffLock } from './locked-versions.mjs';
import { USAGE, strictTransport } from './mac-info.mjs';
import { PAGES, pagesCompiler } from '../native/pages.mjs';
import { installElectronLicenses, readElectronLicenses, verifyElectronLicenses } from './electron-licenses.mjs';
import { verifyInstallerLicenses } from './installer-licenses.mjs';

const require = createRequire(import.meta.url);
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/* the `openfilm` package (Studio, the CLI), where node finds it */
const protocol = dirname(require.resolve('openfilm/package.json'));
const asked = process.argv.find((a) => a.startsWith('--arch='))?.slice('--arch='.length);
const arch = asked === 'x64' || asked === 'arm64' ? asked : process.arch === 'arm64' ? 'arm64' : 'x64';
const askedPlatform = process.argv.find((a) => a.startsWith('--platform='))?.slice('--platform='.length);
const targetPlatform = askedPlatform === 'win' || askedPlatform === 'linux' || askedPlatform === 'mac'
  ? askedPlatform
  : process.platform === 'linux' ? 'linux' : process.platform === 'win32' ? 'win' : 'mac';
const win = targetPlatform === 'win';
const linux = targetPlatform === 'linux';
const mac = targetPlatform === 'mac';
if (linux && arch !== 'x64') throw new Error(`Linux release builds only support --arch=x64 (got ${arch}).`);
const askedTargets = process.argv.filter((a) => a.startsWith('--target=')).flatMap((a) => a.slice('--target='.length).split(',')).filter(Boolean);
const supportedLinuxTargets = ['deb', 'AppImage'];
const linuxTargets = askedTargets.length ? askedTargets : supportedLinuxTargets;
const work = join(desktop, '.release', mac ? arch : `${targetPlatform}-${arch}`);
const stage = join(work, 'app');
const out = join(work, 'out');
/* the Developer ID ("Name (TEAMID)") and its team, from the environment (the release pipeline's secrets) */
const IDENTITY = process.env.OPENFILM_SIGN_IDENTITY?.trim() || '';
const TEAM_ID = process.env.APPLE_TEAM_ID?.trim() || '';
const unsigned = process.argv.includes('--unsigned') || !mac || (!IDENTITY || !TEAM_ID);
if (mac && unsigned && !process.argv.includes('--unsigned')) {
  console.warn('OPENFILM_SIGN_IDENTITY and APPLE_TEAM_ID are not set: building an unsigned app (not notarized). Official builds are signed by the release pipeline.');
}

/* this build's product: its update feed (see the header) */
const official = process.argv.includes('--official');
/* --preview: "OpenFilm Preview", to try a build in apart from an installed OpenFilm: its own name and bundle, data
   folder, Studio home, port and projects (src/flavor.mjs `preview`, from the package's `openfilmFlavor`); no updates */
const preview = process.argv.includes('--preview');
if (preview && official) throw new Error('--preview is never the official build');
if (official && askedTargets.some(target => !linux || !supportedLinuxTargets.includes(target))) {
  throw new Error('--official only accepts --target on Linux for verified installers: ' + supportedLinuxTargets.join(', '));
}
const pkg = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
if (official) checkFestivalSettings(process.env, pkg.version);
// Keep the release command self-contained, including when run from a different workflow.
if (official) {
  await checkEditorSources();
  console.log(await checkSources());
}
const NAME = preview ? 'OpenFilm Preview' : 'OpenFilm';
const executableName = preview ? 'openfilm-preview' : 'openfilm';
const productFile = join(protocol, official ? 'product.official.json' : 'product.json');
const product = JSON.parse(readFileSync(productFile, 'utf8'));
const updates = typeof product.desktop?.updates === 'string' ? product.desktop.updates.trim().replace(/\/+$/, '') : '';
/** Where the packaged app looks for updates (the release's files are uploaded there), or null: it never looks. */
export const FEED = updates ? `${updates}/${targetPlatform}/${arch}` : null;
const NOTARY_PROFILE = process.env.OPENFILM_NOTARY_PROFILE || 'openfilm-notary';

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
/* execFile cannot start the .cmd shims on Windows. Invoke the package managers' JavaScript entry points there. */
const packageManager = (cmd, args, opts) => {
  if (process.platform !== 'win32') return execFileSync(cmd, args, opts);
  const cli = cmd === 'npm' ? join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js') : process.env.npm_execpath;
  if (!cli || !existsSync(cli)) throw new Error(`Cannot find the ${cmd} CLI. Run the release via pnpm with Node.js and npm installed.`);
  return execFileSync(process.execPath, [cli, ...args], opts);
};

/* A running Studio may still need old lazy-loaded chunks. Build both pages
   inside this target's work directory and never empty the checkout's dist. */
rmSync(work, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
const packageRoot = join(work, 'package');
// Ship the live festival in official desktop builds only. Never embed the mock catalog by accident.
const festival2027 = official && process.env.OPENFILM_FESTIVAL_2027 !== '0';
if (official) {
  process.env.VITE_OPENFILM_FESTIVAL_2027 = festival2027 ? '1' : '0';
  process.env.VITE_OPENFILM_FESTIVAL_PREVIEW = '0';
}
const editorDist = join(packageRoot, 'studio/ui/dist');
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
run(process.execPath, [vite, 'build', '--config', 'shell/vite.config.ts', '--outDir', join(stage, 'shell/dist'), '--logLevel', 'warn'], { cwd: desktop });
run(process.execPath, [vite, 'build', '--config', 'studio/ui/vite.config.ts', '--outDir', editorDist, '--logLevel', 'warn'], { cwd: protocol });
if (official) checkFestivalPages({ Studio: editorDist, 'The desktop window': join(stage, 'shell/dist') }, pkg.version);

/* 2. the stage */
// Desktop packs with --ignore-scripts. NSIS runs on macOS with a Windows helper from the same revision.
const platform = win ? 'win32' : linux ? 'linux' : 'darwin';
const ledger = `bin/color-ledger/${platform}-${arch}/openfilm-color-ledger${win ? '.exe' : ''}`;
if (platform === process.platform && arch === process.arch) {
  run(process.execPath, [join(protocol, 'scripts/build-color-ledger.mjs')], { cwd: protocol });
}
if (!existsSync(join(protocol, ledger))) throw new Error(`Missing target color ledger: ${ledger}`);
cpSync(join(desktop, 'src'), join(stage, 'src'), { recursive: true, filter: (from) => !from.endsWith('.test.mjs') });
if (linux) cpSync(join(desktop, 'build/icon.png'), join(stage, 'build/icon.png'));
/* the mark OpenFilm shows in the notification area (main.mjs showTray): Windows' own icon of OpenFilm.exe, as Electron
   asks the shell for it, is the plain program icon every .exe without one gets, not the one resedit wrote */
if (win) cpSync(join(desktop, 'build/icon.ico'), join(stage, 'build/icon.ico'));
const pack = (dir) => packageManager('npm', ['pack', '--ignore-scripts', '--pack-destination', work, '--silent'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').pop();
/* the plugins that come with OpenFilm go in the package's own folder while it is packed (the release packs with
   --ignore-scripts, so the package's prepack does not), then away again */
run(process.execPath, [join(protocol, 'scripts/bundle-plugins.mjs')], { cwd: protocol });
try {
  // Let npm select the package files. Keep only this build's editor in the tarball.
  const [listing] = JSON.parse(packageManager('npm', ['pack', '--dry-run', '--ignore-scripts', '--json'], {
    cwd: protocol, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  }));
  copyPackageInputs(protocol, packageRoot, listing.files.filter(({ path }) => {
    const name = path.replaceAll('\\', '/');
    return !name.startsWith('bin/color-ledger/') || name === ledger;
  }));
} finally {
  run(process.execPath, [join(protocol, 'scripts/bundle-plugins.mjs'), '--clean'], { cwd: protocol });
}
const packed = pack(packageRoot);
const dependencies = { ...pkg.dependencies, openfilm: `file:../${packed}` };
/* npm takes the versions pnpm's lockfile has (locked-versions.mjs): what the tests ran with, not the latest */
const lockedTree = JSON.parse(packageManager('pnpm', ['list', '--prod', '--depth', 'Infinity', '--json'], { cwd: desktop, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }))[0];
writeFileSync(join(stage, 'package.json'), `${JSON.stringify({
  name: 'openfilm-desktop',
  productName: NAME,
  ...(linux ? { desktopName: `${executableName}.desktop` } : {}),
  ...(preview ? { openfilmFlavor: 'preview' } : {}),
  version: pkg.version,
  description: pkg.description,
  homepage: 'https://openfilm.dev',
  author: 'OpenFilm',
  license: pkg.license,
  private: true,
  type: 'module',
  /* src/boot.mjs: it starts the app, and says when files of the installation are missing */
  main: pkg.main,
  dependencies,
  overrides: lockedOverrides(lockedTree, pkg.dependencies),
}, null, 2)}\n`);
packageManager('npm', ['install', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'], { cwd: stage, stdio: 'inherit' });
const offLock = versionsOffLock(lockedTree, join(stage, 'node_modules'));
if (offLock.length) {
  throw new Error(`The installer's packages are not the lockfile's:\n${offLock.map((p) => `  ${p.name} ${p.version} (locked: ${p.locked.join(', ')})`).join('\n')}`);
}
const installedLedger = join(stage, 'node_modules/openfilm', ledger);
if (!readFileSync(installedLedger).equals(readFileSync(join(protocol, ledger)))) throw new Error(`Incorrect color ledger: ${ledger}`);
if (!win) accessSync(installedLedger, constants.X_OK);
/* the build's product file */
if (festival2027) {
  product.desktop = { ...product.desktop, festival2027: true };
  writeFileSync(join(stage, 'node_modules/openfilm/product.json'), JSON.stringify(product));
} else {
  cpSync(productFile, join(stage, 'node_modules/openfilm/product.json'));
}
/* the pages that go into the installer, as npm put them there */
if (official) checkFestivalPages({ Studio: join(stage, 'node_modules/openfilm/studio/ui/dist'), 'The desktop window': join(stage, 'shell/dist') }, pkg.version);

/* 2b. ffmpeg, the headless browser, Node and macOS helpers for the target platform and chip */
const runtime = join(work, 'runtime');
const { ffmpegDownloadable, fetchFfmpeg } = await import(pathToFileURL(join(desktop, 'src/ffmpeg-runtime.mjs')).href);
if (ffmpegDownloadable(platform, arch)) await fetchFfmpeg(join(runtime, 'ffmpeg'), { platform, arch, license: true });
else console.warn(`No ffmpeg build for ${platform}-${arch}: this app downloads none either; people install their own.`);
const playwrightPlatform = win
  ? 'win64'
  : linux
    ? 'ubuntu22.04-x64'
    : arch === 'arm64' ? 'mac15-arm64' : 'mac15';
const playwright = join(stage, 'node_modules/playwright-core');
run(process.execPath, [join(playwright, 'cli.js'), 'install', 'chromium-headless-shell'], {
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(runtime, 'ms-playwright'), PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: playwrightPlatform },
});
await prepareMediaNotices(runtime, playwright, platform, arch);
// Compile the packaged sources so the release also catches any Swift file missing from npm pack.
const helpers = mac ? (await import(pathToFileURL(join(stage, 'node_modules/openfilm/src/macos-helpers.mjs')).href)).swiftHelpers(arch) : [];
for (const helper of helpers) run('/usr/bin/xcrun', helper.args(join(runtime, helper.name)));
const node = await fetchNode(join(runtime, 'node'), { platform, arch });
if (mac && !nodeSignedByItsMakers(node)) throw new Error(`${node} is not the Node the Node.js Foundation signed.`);
/* what that Node runs, which it reads only outside the archive */
const unpacked = nodeProgramFiles(stage, NODE_ENTRIES);

/* 3. the app */
// Check both the installed dependencies and the separately packaged runtime.
for (const directory of [stage, runtime]) {
  const weight = readdirSync(directory, { recursive: true }).find(file => modelWeights.test(file));
  if (weight) throw new Error(`Download model weights on demand instead of packaging ${weight}`);
}
const linuxIcons = linux ? extractLinuxIcons(join(desktop, 'build/icon.icns'), join(work, 'icons')) : null;
const builder = require('electron-builder');
const appId = preview ? 'dev.openfilm.desktop.preview' : 'dev.openfilm.desktop';
const electronVersion = require('electron/package.json').version;
const env = unsigned || !mac ? { CSC_IDENTITY_AUTO_DISCOVERY: 'false' } : { APPLE_KEYCHAIN_PROFILE: NOTARY_PROFILE, APPLE_TEAM_ID: TEAM_ID };
Object.assign(process.env, env);
/* Windows: every file packed in a method the installer unpacks (installer-files.mjs INSTALLER_7Z_METHODS), checked
   once the package is made */
if (win) process.env.ELECTRON_BUILDER_7Z_FILTER = PACKAGE_FILTER;
/** Windows: the packaged app, as afterPack found it */
let windowsApp = null;
let electronLicenses;
let packedResources;
await builder.build({
  projectDir: stage,
  publish: 'never',
  ...(win ? { win: ['nsis'] } : linux ? { linux: linuxTargets } : { mac: ['dmg', 'zip'] }),
  [arch]: true,
  config: {
    afterExtract: ({ appOutDir }) => {
      electronLicenses = readElectronLicenses(appOutDir, platform, electronVersion);
    },
    afterPack: async (context) => {
      packedResources = context.packager.getResourcesDir(context.appOutDir);
      installElectronLicenses(packedResources, electronLicenses);
      writeDesktopNotices(packedResources, stage, platform + '-' + arch, electronVersion, editorDist);
      await verifyMediaNotices(join(packedResources, 'runtime'), platform, arch);
      await verifyFfmpegRelease(join(packedResources, 'runtime'), platform, arch);
      await verifyBrowserRelease(join(packedResources, 'runtime'), platform, arch);
      if (win) {
        await windowsResources(context);
        /* the headless browser is Playwright's x64 one on ARM computers too, which Electron's ARM compiler does not fit */
        if (arch === 'x64') addShaderCompiler(context.appOutDir, playwright);
        /* the count of its files, which the installer checks what it unpacked against (build/installer.nsh) */
        writePackageRecord(context.appOutDir);
        windowsApp = context.appOutDir;
        requireListedProgramFiles(context);
      } else if (mac) {
        /* Restore App Transport Security and sign the standalone helpers before signing the app. */
        strictTransport(join(context.appOutDir, `${NAME}.app`, 'Contents/Info.plist'));
        /* an export's unseen windows: beside the app's own program, whose framework it runs. It is signed as that one is,
           with the rest of the app */
        if (arch === 'arm64') run('/usr/bin/xcrun', pagesCompiler(join(context.appOutDir, `${NAME}.app`, 'Contents/MacOS', PAGES)));
        // The standalone Swift helpers need none of Electron's inherited entitlements.
        for (const { name } of helpers) {
          const program = join(context.appOutDir, `${NAME}.app`, 'Contents/Resources/runtime', name);
          run('/usr/bin/codesign', ['--force', '--sign', ...(unsigned ? ['-'] : [`Developer ID Application: ${IDENTITY}`, '--timestamp']),
            '--options', 'runtime', '--identifier', `${appId}.${name}`, program]);
        }
        if (!unsigned) signNode(context);
      }
    },
    /* unsigned on a Mac: signed ad hoc, whole, before the .dmg and .zip are made. Electron's fuses are written into
       its framework after the linker signed it, and an Apple chip kills a program whose pages no longer match its
       signature ("Code Signature Invalid") the moment it starts */
    afterSign: mac && unsigned ? (context) => adHocSign(context) : undefined,
    ...(linux ? { executableName, toolsets: { appimage: '1.0.3' } } : {}),
    linux: {
      icon: linuxIcons ?? join(desktop, 'build/icon.png'),
      category: 'AudioVideo',
      maintainer: 'OpenFilm <support@openfilm.dev>',
      vendor: 'OpenFilm',
      synopsis: pkg.description,
      syncDesktopName: true,
    },
    deb: {
      packageName: executableName,
      packageCategory: 'video',
      /* t64 alternatives keep the package installable across Ubuntu 22.04 and Ubuntu 24.04–26.04 / Debian 13+ */
      depends: [
        'libgtk-3-0t64 | libgtk-3-0',
        'libnotify4',
        'libnss3',
        'libxss1',
        'libxtst6',
        'xdg-utils',
        'libatspi2.0-0t64 | libatspi2.0-0',
        'libuuid1',
        'libsecret-1-0',
      ],
      /* the downloads keep one name from version to version, as the .dmg and .exe do: the website links the latest
         release's by it (OpenFilm-x64.deb, OpenFilm-x64.AppImage) */
      artifactName: `${NAME.replace(' ', '-')}-${arch}.\${ext}`,
    },
    appImage: {
      /* also what the app updates itself from (latest-linux.yml): a name without a version is overwritten in place, so
         a launcher pointing at it keeps working after an update */
      artifactName: `${NAME.replace(' ', '-')}-${arch}.\${ext}`,
    },
    win: {
      icon: join(desktop, 'build/icon.ico'),
      /* resedit writes the icon and version (afterPack); rcedit would need wine on this Mac */
      signAndEditExecutable: false,
      artifactName: `${NAME.replace(' ', '-')}-Setup-\${arch}.\${ext}`,
    },
    nsis: {
      include: join(desktop, 'build/installer.nsh'),
      /* electron-builder leaves these out of its archive and adds them back apart, skipping node_modules: the
         library's previews (node_modules/openfilm/library/.../preview.mp4) would never reach the computer */
      preCompressedFileExtensions: null,
      /* the installer asks where to put the app (the person's own folder by default), so it need not live on C: */
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      perMachine: false,
      installerIcon: join(desktop, 'build/icon.ico'),
      uninstallerIcon: join(desktop, 'build/icon.ico'),
      shortcutName: NAME,
      deleteAppDataOnUninstall: false,
      artifactName: `${NAME.replace(' ', '-')}-Setup-\${arch}.\${ext}`,
    },
    appId,
    /* openfilm:// links: a page of openfilm.dev opens the app on what it names (src/deep-links.mjs); OpenFilm Preview
       its own scheme, so an installed preview never takes openfilm.dev's links (schemeOf) */
    protocols: [{ name: NAME, schemes: [preview ? 'openfilm-preview' : 'openfilm'] }],
    productName: NAME,
    copyright: 'Copyright © 2026 OpenFilm',
    electronVersion,
    asar: true,
    /* what the app's own Node runs (2b): the CLI the agents run, the agents' adapters, OpenFilm's own agent, what Studio
       starts, and every package they need. The rest (the main process's own code, the updater) stays in the archive */
    asarUnpack: unpackPatterns(unpacked),
    files: ['src/**/*', 'shell/dist/**/*', 'package.json', 'node_modules/**/*',
      ...(linux ? ['build/icon.png'] : []), ...(win ? ['build/icon.ico', WINDOWS_DEPENDENCY_EXCLUDE] : [WINDOWS_ONLY_EXCLUDE])],
    /* The runtime programs (2b) run as files of their own beside the archive. */
    extraResources: [{ from: runtime, to: 'runtime' }],
    directories: { output: out, buildResources: join(desktop, 'build') },
    electronFuses: {
      /* the app never runs as Node: its Node programs have a Node of their own (2b, src/node-runtime.mjs) */
      runAsNode: false,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      /* Electron embeds ASAR integrity hashes on macOS and Windows only; Linux does not embed one in its ELF binary */
      enableEmbeddedAsarIntegrityValidation: !linux,
      onlyLoadAppFromAsar: true,
    },
    /* one feed folder for both channels: the app reads latest(-mac).yml, or beta(-mac).yml when Beta Updates is on
       (src/update-channel.mjs); publishing puts this build's feed under either name. An update downloads only the
       blocks that changed, one range a request (the downloads answer one range at a time) */
    publish: FEED ? [{ provider: 'generic', url: FEED, channel: 'latest', useMultipleRangeRequest: false }] : null,
    mac: {
      category: 'public.app-category.video',
      icon: join(desktop, 'build/icon.icns'),
      minimumSystemVersion: '13.0',
      /* the .zip the updater downloads; the .dmg has its own name (dmg.artifactName) */
      artifactName: `${NAME.replace(' ', '-')}-\${version}-\${arch}-mac.\${ext}`,
      hardenedRuntime: true,
      gatekeeperAssess: false,
      entitlements: join(desktop, 'build/entitlements.mac.plist'),
      entitlementsInherit: join(desktop, 'build/entitlements.mac.plist'),
      /* The runtime programs are signed separately in afterPack. Pictures, sound, fonts and the like are no code: the
         app's signature seals them as they are. Signed one by one, each asks Apple's time server, over a thousand times,
         and one answer that does not come starts the signing again from the first file. */
      signIgnore: ['/Contents/Resources/runtime/node/node$', ...helpers.map(({ name }) => `/Contents/Resources/runtime/${name}$`),
        '\\.(?:avif|gif|jpe?g|png|webp|icns|mp3|mp4|webm|ttf|woff2?|wasm|pak)$'],
      /* what macOS says when the app first asks for the microphone, the camera, and what it does not use (mac-info.mjs) */
      extendInfo: { ...USAGE },
      ...(unsigned ? { identity: null } : { identity: IDENTITY, notarize: true }),
    },
    /* the downloads keep one name from version to version: the website links the latest release's by it */
    dmg: { title: NAME, artifactName: `${NAME.replace(' ', '-')}-\${arch}.\${ext}` },
  },
});

verifyElectronLicenses(packedResources, electronLicenses);
verifyDesktopNotices(packedResources, stage, platform + '-' + arch, electronVersion, editorDist);
if (win) {
  /* the package as the installer holds it: a file electron-builder added after afterPack that the count does not leave
     out (installer-files.mjs ADDED_AFTER_PACK) would make every installation of this version stop as unpacked wrong */
  const recorded = Number.parseInt(readFileSync(join(windowsApp, ...PACKAGE_RECORD.split('\\')), 'utf8'), 10);
  const counted = countPackageFiles(windowsApp);
  if (counted !== recorded) throw new Error(`${windowsApp} has ${counted} files where its ${PACKAGE_RECORD} says ${recorded}: the installer would refuse it`);
  verifyWindowsPrograms(packedResources);
  /* and every file of the package in the installer is one the installer's 7-Zip plugin unpacks: one it cannot, it
     leaves out, and the count above then stops every installation */
  const setup = join(out, `${NAME.replace(' ', '-')}-Setup-${arch}.exe`);
  const undecodable = undecodableFiles(await installerPackageListing(setup));
  if (undecodable.length) {
    throw new Error(`The installer's 7-Zip plugin (Nsis7z 19.00) cannot unpack these files of ${basename(setup)}:\n${undecodable.map((f) => `  ${f.path} (${f.method})`).join('\n')}`);
  }
}
if (mac) {
  const app = join(out, arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`);
  for (const { name } of helpers) {
    const program = join(app, 'Contents/Resources/runtime', name);
    run('/usr/bin/lipo', [program, '-verify_arch', arch === 'arm64' ? 'arm64' : 'x86_64']);
    run('/usr/bin/codesign', ['--verify', '--strict', program]);
  }
  /* an export's unseen windows start, out of this very package: without them it is drawn in the headless browser, at a
     quarter of the speed, and nothing says so */
  if (arch === 'arm64') {
    const program = join(app, 'Contents/MacOS', PAGES);
    run('/usr/bin/lipo', [program, '-verify_arch', 'arm64']);
    run('/usr/bin/codesign', ['--verify', '--strict', program]);
    if (process.arch === 'arm64') {
      const { launchPages } = await import(pathToFileURL(join(stage, 'node_modules/openfilm/src/macos-pages.mjs')).href);
      await (await launchPages(program)).close();
    }
  }
  /* the Node that ships, as electron-builder left it (mac.signIgnore): still signed for its chip, and it starts */
  if (!unsigned) checkedNode(join(app, 'Contents/Resources/runtime/node/node'));
}
if (mac && !unsigned && FEED) {
  const app = join(out, arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  run('/usr/bin/xcrun', ['stapler', 'validate', app]);
  /* 4. the download */
  const dmg = join(out, `${NAME.replace(' ', '-')}-${arch}.dmg`);
  run('/usr/bin/codesign', ['--sign', `Developer ID Application: ${IDENTITY}`, '--timestamp', dmg]);
  run('/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', NOTARY_PROFILE, '--wait']);
  run('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
  run('/usr/sbin/spctl', ['-a', '-t', 'open', '--context', 'context:primary-signature', '-v', dmg]);
  /* signing and stapling changed the .dmg: the feed lists it as it is now (the updater itself takes the .zip) */
  const bytes = readFileSync(dmg);
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const feed = join(out, 'latest-mac.yml');
  const name = basename(dmg);
  writeFileSync(feed, readFileSync(feed, 'utf8').replace(new RegExp(`(- url: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\\s+sha512: )\\S+(\\n\\s+size: )\\d+`), `$1${sha512}$2${bytes.length}`));
  if (!readFileSync(feed, 'utf8').includes(sha512)) throw new Error('the feed does not list the signed .dmg');
}
/* Read the actual downloads, including the update archive. The Windows check runs inside installerPackageListing. */
const downloads = mac ? ['dmg', 'zip'] : linux ? linuxTargets.filter(target => supportedLinuxTargets.includes(target)) : [];
for (const type of downloads) {
  const files = readdirSync(out).filter((name) => name.endsWith(`.${type}`));
  if (files.length !== 1) throw new Error(`Expected one .${type} package in ${out}, found ${files.length}`);
  await verifyInstallerLicenses(join(out, files[0]), packedResources, NAME, arch);
}
console.log(`\n${readdirSync(out).filter((f) => /\.(dmg|zip|exe|deb|AppImage)$|^(?:latest|beta).*\.yml$/.test(f)).map((f) => join(out, f)).join('\n')}`);
console.log(`feed: ${FEED ?? 'none (a build of this source: it never looks for updates)'}`);
const feedFile = win ? 'latest.yml' : linux ? 'latest-linux.yml' : 'latest-mac.yml';
if (FEED && (!linux || linuxTargets.includes('AppImage')) && !existsSync(join(out, feedFile))) process.exitCode = 1;

/**
 * The app's Node, signed as OpenFilm's before electron-builder signs the rest (which leaves it be: mac.signIgnore),
 * with only what Node needs on the chip built for (bundled-node.mjs `nodeEntitlements`). Check it before signing
 * and notarizing the app. An Intel Node signed as the Apple-chip one stops as it starts (openfilm/openfilm#549).
 * @param {{ appOutDir: string }} context
 */
function signNode(context) {
  const program = join(context.appOutDir, `${NAME}.app`, 'Contents/Resources/runtime/node/node');
  execFileSync('/usr/bin/codesign', ['--force', '--sign', `Developer ID Application: ${IDENTITY}`, '--options', 'runtime', '--timestamp',
    '--identifier', `${appId}.node`, '--entitlements', nodeEntitlements(arch), program], { stdio: 'inherit' });
  checkedNode(program);
}

/** The app's Node, checked as signed for `arch` (bundled-node.mjs `checkSignedNode`), and said so. @param {string} program */
function checkedNode(program) {
  const { ran } = checkSignedNode(program, { arch });
  console.log(ran
    ? `${program}: signed for ${arch} (${basename(nodeEntitlements(arch))}), and it starts.`
    : `${program}: signed for ${arch} (${basename(nodeEntitlements(arch))}); not started: this Mac cannot run an Apple-chip program.`);
}

/** An unsigned Mac app signed ad hoc (no identity), all of it, so it starts. @param {{ appOutDir: string }} context */
function adHocSign(context) {
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', join(context.appOutDir, `${NAME}.app`)], { stdio: 'inherit' });
}

/**
 * The Windows uninstaller removes the program files build/installer.nsh names and nothing else, so what people keep in
 * the installation folder stays: a file of this package that it does not name would be left behind for good.
 * @param {{ appOutDir: string }} context
 */
function requireListedProgramFiles(context) {
  const lists = programFiles(readFileSync(join(desktop, 'build/installer.nsh'), 'utf8'), `${NAME}.exe`);
  const unlisted = unlistedProgramFiles(context.appOutDir, lists);
  if (unlisted.length) {
    throw new Error(`build/installer.nsh does not list these program files, so the uninstaller would leave them behind:\n${unlisted.map((path) => `  ${path}`).join('\n')}`);
  }
}

/**
 * 7-Zip's technical listing (`l -slt`) of the package a Windows installer holds (build/installer.nsh unpacks it from
 * `$OpenFilmStage\app.7z`), taken out of the installer with electron-builder's own 7-Zip: electron-builder deletes the
 * package it made once the installer is built.
 * @param {string} setup @returns {Promise<string>}
 */
async function installerPackageListing(setup) {
  const program = await createRequire(require.resolve('electron-builder'))('app-builder-lib/out/toolsets/7zip').getPath7za();
  const read = (/** @type {string[]} */ args) => execFileSync(program, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const listing = read(['l', '-slt', setup]);
  // The standalone Windows 7za lacks the NSIS handler. It opens the embedded
  // 7z directly, so there is no outer app.7z entry to extract a second time.
  const header = listing.split(/\r?\n-{10}\r?\n/, 1)[0];
  if (/^Type = 7z\r?$/m.test(header) && /^Offset = [1-9]\d*\r?$/m.test(header)) {
    await verifyInstallerLicenses(setup, packedResources, NAME, arch);
    return listing;
  }
  const inside = [...listing.matchAll(/^Path = (.*\.7z)\r?$/gm)].map((m) => m[1]);
  if (inside.length !== 1) throw new Error(`${setup} holds ${inside.length} packages (.7z) where it was built with one`);
  const at = join(work, 'installer-package');
  rmSync(at, { recursive: true, force: true });
  try {
    read(['e', '-y', `-o${at}`, setup, inside[0]]);
    const archive = join(at, basename(inside[0]));
    await verifyInstallerLicenses(archive, packedResources, NAME, arch);
    return read(['l', '-slt', archive]);
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

/** OpenFilm.exe's icon and version, as rcedit would write them. */
async function windowsResources(context) {
  const ResEdit = await import('resedit');
  const PE = await import('pe-library');
  const file = join(context.appOutDir, `${NAME}.exe`);
  const exe = PE.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(join(desktop, 'build/icon.ico')));
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((item) => item.data));
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ?? ResEdit.Resource.VersionInfo.createEmpty();
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  info.setFileVersion(major, minor, patch, 0, 1033);
  info.setProductVersion(major, minor, patch, 0, 1033);
  info.setStringValues({ lang: 1033, codepage: 1200 }, {
    ProductName: 'OpenFilm', FileDescription: 'OpenFilm', CompanyName: 'OpenFilm', OriginalFilename: 'OpenFilm.exe',
    InternalName: 'OpenFilm', LegalCopyright: 'Copyright © 2026 OpenFilm', FileVersion: pkg.version, ProductVersion: pkg.version,
  });
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(file, Buffer.from(exe.generate()));
}

/**
 * Extract standard freedesktop hicolor PNG sizes (32–512 px; hicolor's index.theme stops at 512x512, so a lone
 * 1024x1024 PNG is ignored by GNOME/GTK app launchers) from build/icon.icns into `dir`.
 * @param {string} icnsFile @param {string} dir @returns {string}
 */
function extractLinuxIcons(icnsFile, dir) {
  const bytes = readFileSync(icnsFile);
  mkdirSync(dir, { recursive: true });
  const sizes = new Map([['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512]]);
  let count = 0;
  for (let at = 8; at + 8 <= bytes.length;) {
    const type = bytes.toString('ascii', at, at + 4);
    const len = bytes.readUInt32BE(at + 4);
    if (len < 8 || at + len > bytes.length) break;
    const size = sizes.get(type);
    const payload = bytes.subarray(at + 8, at + len);
    if (size && payload.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
      writeFileSync(join(dir, `${size}x${size}.png`), payload);
      count += 1;
    }
    at += len;
  }
  if (!count) throw new Error(`No standard PNG icons found in ${icnsFile}`);
  return dir;
}

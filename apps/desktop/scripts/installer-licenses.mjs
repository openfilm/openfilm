/**
 * Reopen the download, independently of the directory electron-builder signed.
 * Do not launch anything in it. The Windows caller already has the NSIS inner 7z.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { packageNoticePaths } from '../../../scripts/package-notices.mjs';
import { noticesFile } from '../../../scripts/third-party.mjs';
import { ffmpegDownloadable } from '../src/ffmpeg-runtime.mjs';
import { WINDOWS_PROGRAMS } from './installer-files.mjs';
import { shellInfo } from './media-notices.mjs';

const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('electron-builder'));
const { getPath7za } = builder('app-builder-lib/out/toolsets/7zip');
const { statFile, uncache } = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');

function requiredFiles(resources, platform, arch) {
  const suffix = platform === 'win32' ? '.exe' : '';
  const { directory, folder } = shellInfo(platform, arch);
  const browser = `runtime/ms-playwright/${directory}/${folder}`;
  const files = new Set([
    'app.asar', 'licenses/LICENSE.OpenFilm.txt', 'licenses/LICENSE.electron.txt', 'licenses/LICENSES.chromium.html', 'licenses/ELECTRON-SOURCE.txt',
    'licenses/THIRD_PARTY_NOTICES.md', 'licenses/THIRD_PARTY_LICENSES.txt', 'licenses/STUDIO_LICENSES.txt', 'licenses/DESKTOP_DEPENDENCIES.txt',
    'licenses/EDITOR_SOURCES.json', 'licenses/SOURCES.md', 'licenses/SOURCE-MANIFEST.json', 'licenses/MEDIA-SOURCES.md',
    'runtime/node/LICENSE', 'runtime/ms-playwright/SOURCE', `runtime/node/node${suffix}`,
    `${browser}/ABOUT`, `${browser}/LICENSE.headless_shell`, `${browser}/chrome-headless-shell${suffix}`,
  ]);
  if (platform === 'win32') for (const { resource } of WINDOWS_PROGRAMS) files.add(resource);
  // Hashing app.asar covers embedded notices, but only the header for external
  // files. Follow the checked archive's actual layout for each entry.
  const archive = join(resources, 'app.asar');
  uncache(archive);
  const notices = packageNoticePaths().map(file => 'node_modules/openfilm/' + file);
  for (const file of [...notices, 'shell/dist/' + noticesFile]) {
    const entry = statFile(archive, file, false);
    if (!entry.size) throw Error('Expected a non-empty ASAR notice ' + file);
    if (entry.unpacked) files.add('app.asar.unpacked/' + file);
  }
  // Cross-builds must follow the target's availability, not the host's.
  if (ffmpegDownloadable(platform, arch)) {
    files.add('runtime/ffmpeg/SOURCE');
    files.add('runtime/ffmpeg/LICENSE');
    files.add(`runtime/ffmpeg/ffmpeg${suffix}`);
    files.add(`runtime/ffmpeg/ffprobe${suffix}`);
    if (platform === 'win32') files.add('runtime/ffmpeg/README');
  }
  // Include all additional notices from the verified build, including the target's browser and FFmpeg copies.
  for (const folder of ['licenses', 'runtime']) {
    for (const entry of readdirSync(join(resources, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || (folder === 'runtime' && !/^(ABOUT|LICENSE.*|NOTICE.*|README|SOURCE)$/.test(entry.name))) continue;
      files.add(relative(resources, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    }
  }
  return [...files];
}

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyInstallerLicenses(artifact, resources, productName, arch) {
  const type = extname(artifact);
  const root = {
    '.dmg': `${productName}/${productName}.app/Contents/Resources`,
    '.zip': `${productName}.app/Contents/Resources`,
    '.deb': `./opt/${productName}/resources`,
    '.AppImage': 'resources',
    '.7z': 'resources',
  }[type];
  if (!root) throw new Error(`Unexpected desktop package: ${artifact}`);
  const platform = type === '.7z' ? 'win32' : ['.deb', '.AppImage'].includes(type) ? 'linux' : 'darwin';
  if (arch !== 'x64' && !(arch === 'arm64' && platform !== 'linux')) {
    throw new Error(`Unexpected installer target: ${platform}-${arch}`);
  }
  const files = requiredFiles(resources, platform, arch);
  const program = await getPath7za();
  const at = mkdtempSync(join(tmpdir(), 'openfilm-notices-'));
  try {
    const entries = files.map((file) => `${root}/${file}`);
    // AppImages begin with an ELF launcher. Ask 7-Zip for the embedded SquashFS instead.
    // Force ar on DEB or 7-Zip may skip straight into data.tar, bypassing the control file.
    const format = type === '.AppImage' ? ['-tSquashFS'] : type === '.deb' ? ['-tAr'] : [];
    const members = type === '.deb' ? ['control.tar.*', 'data.tar.*'] : entries;
    execFileSync(program, ['x', '-y', `-o${at}`, ...format, artifact, ...members]);
    if (type === '.deb') {
      // DEB is an ar containing two compressed tarballs. Unpack only the selected files.
      for (const [name, paths] of [['control', ['./control']], ['data', entries]]) {
        const tar = readdirSync(at).find((entry) => entry.startsWith(`${name}.tar.`));
        if (!tar) throw new Error(`${artifact} is missing ${name}.tar`);
        execFileSync('tar', ['-xf', tar, ...paths], { cwd: at });
      }
      if (!/^License:\s*MIT\s*$/m.test(readFileSync(join(at, 'control'), 'utf8'))) throw new Error(`${artifact} must declare MIT`);
    }
    for (const file of files) {
      const original = join(resources, file);
      const copy = join(at, root, file);
      const before = lstatSync(original, { throwIfNoEntry: false });
      const after = lstatSync(copy, { throwIfNoEntry: false });
      if (!before?.isFile() || !before.size || !after?.isFile() || before.size !== after.size ||
          await digest(original) !== await digest(copy)) {
        throw new Error(`${artifact} does not contain the checked copy of ${file}`);
      }
    }
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

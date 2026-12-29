/**
 * Keep the notices for the runtime copies separate from Electron's. The
 * renderer uses Chrome Headless Shell; OpenFilm's media commands use the
 * independently pinned ffmpeg/ffprobe distribution.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ffmpegDownloadable, ffmpegIn, sourceNote } from '../src/ffmpeg-runtime.mjs';

// SHA-256 of the original documents, checked against the upstream archives.
// Revisit the license *and* the distribution terms when updating the browser.
const SHELL = {
  version: '156.0.8078.4',
  revision: '1248',
  // SHA-256 of sorted "sha256  relative/path\n" records from each upstream ZIP.
  // Check before signing or adding the Windows shader compiler.
  files: {
    'mac-arm64': 'b6ff3c2fa08f78a210f7052c3de72260eab8d409da87ca9cf9cd14958f31f030',
    'mac-x64': 'd0a512b8a3e7c9f14f176e95093defd93438f055ebe250e52a0f852a30cc1437',
    linux64: '55931e9e96afabf676bcb35d41aaf9e4328237a60ed513c75f6f12c661aa5d2c',
    win64: 'cad8dfe15aed99d1897b99c2ccdafb41a56cdc770c14f40ce35ca3d577815e44',
  },
  license: {
    darwin: 'a2196c2e406ebe900cd6403a033935ecc641a971b7f2a57bd8c24afa9574e492',
    linux: '80253764cf5dde31aae6aa57ff29d460947d110f3eae31cb9cf208fb5ffcc089',
    win32: '1b6e83846a68f8f0a383057c78d180d58ec11a0abfcba380f11d5c2f4b45b273',
  },
};
const GPL3 = '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903';
const GYAN_README = '0342de6bb39dd421cbec2c00d89ad274b640d75ad3f2cab09ffd647ce2d8f949';

function requireOriginal(file, sha256) {
  if (createHash('sha256').update(readFileSync(file)).digest('hex') !== sha256) {
    throw new Error(`Unexpected media notice content in ${file}. Compare it with the target's upstream archive.`);
  }
}

export function shellInfo(platform, arch) {
  // As in release.mjs, Playwright installs the x64 browser even on Windows ARM.
  const target = platform === 'win32' ? 'win64' : platform === 'linux' ? 'linux64' : `mac-${arch}`;
  const folder = `chrome-headless-shell-${target}`;
  const directory = `chromium_headless_shell-${SHELL.revision}`;
  return {
    directory, folder, version: SHELL.version, filesDigest: SHELL.files[target],
    source: [
      `Chrome Headless Shell ${SHELL.version} (${target}), Playwright revision ${SHELL.revision}`,
      `Original distribution: https://storage.googleapis.com/chrome-for-testing-public/${SHELL.version}/${target}/${folder}.zip`,
      `Product information: ${directory}/${folder}/ABOUT`,
      `Bundled notices: ${directory}/${folder}/LICENSE.headless_shell`,
      `Chromium source: https://chromium.googlesource.com/chromium/src/+/refs/tags/${SHELL.version}`,
      'The third-party notices cover components within the browser. The Chrome distribution has its own terms.',
      'https://www.google.com/chrome/terms/',
      '',
    ].join('\n'),
  };
}

// Extracted distributions, before platform signing changes executable bytes.
const tools = {
  'darwin-arm64': ['e7b9fcd97f95f333512d6e8b8ac24d9dbc08f189f36047695499bd7b57214b22', 'ded4c698b8ff38d0bc1fd30fcc5e768dc46f58bc15a8dfd61f98615ba49cde5c'],
  'darwin-x64': ['62c87854d851f202fc4a29bdda0fe7b6ebcddd37b863482ce1bdc81151b03fe4', 'd530823f480a3c7eb6334f18a00197d1e9f1070e86172b9aa89c4bf4022bd879'],
  'linux-x64': ['080f4ec79a5f2a28e59cbacb4be1319dbefb7cf31fd5656418a9429c1b553e51', '06c42aceb3540ac7d536c1e8ce865259e3f39df211c6acb53c48606ef54fdea2'],
  'win32-x64': ['3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec', 'f0d36ecbbdd3bcfac3efa078c96c7271c2e68b3810595552ac3b7f17e9a65c52'],
};

export async function verifyFfmpegRelease(runtime, platform, arch) {
  if (!ffmpegDownloadable(platform, arch)) return;
  for (const [index, name] of ['ffmpeg', 'ffprobe'].entries()) {
    const path = join(runtime, 'ffmpeg', name + (platform === 'win32' ? '.exe' : ''));
    if (!lstatSync(path).isFile()) throw Error('Invalid media executable ' + path);
    const file = createHash('sha256');
    for await (const chunk of createReadStream(path)) file.update(chunk);
    if (file.digest('hex') !== tools[platform + '-' + arch]?.[index]) throw Error('Unreviewed media executable ' + path);
  }
}

/** Verify every browser file in the staged app, including libraries and language resources. */
export async function verifyBrowserRelease(runtime, platform, arch) {
  const { directory, folder, filesDigest } = shellInfo(platform, arch);
  const root = join(runtime, 'ms-playwright', directory, folder);
  const paths = [];
  function visit(rel) {
    const here = join(root, rel);
    if (!lstatSync(here).isDirectory()) throw new Error('Invalid browser directory ' + here);
    for (const item of readdirSync(here, { withFileTypes: true })) {
      const path = rel ? rel + '/' + item.name : item.name;
      if (item.isDirectory()) visit(path);
      else if (item.isFile()) paths.push(path);
      else throw new Error('Unexpected browser entry ' + path);
    }
  }
  visit('');
  const tree = createHash('sha256');
  for (const path of paths.sort()) {
    const file = createHash('sha256');
    for await (const chunk of createReadStream(join(root, path))) file.update(chunk);
    tree.update(file.digest('hex') + '  ' + path + '\n');
  }
  if (tree.digest('hex') !== filesDigest) throw new Error('Browser files differ from the reviewed ' + folder + ' archive');
}

/** Operates only on the temporary installation created for this release. */
export function prepareMediaNotices(runtime, playwright, platform, arch) {
  const { browsers } = JSON.parse(readFileSync(join(playwright, 'browsers.json'), 'utf8'));
  const shell = browsers.find(b => b.name === 'chromium-headless-shell');
  if (shell?.revision !== SHELL.revision || shell.browserVersion !== SHELL.version) {
    throw new Error('Review the new Playwright headless browser and update media-notices.mjs before packaging.');
  }
  const root = join(runtime, 'ms-playwright');
  // Playwright installs these as side effects. They serve its video-recording
  // API and Windows dependency diagnostics, neither used at runtime here.
  for (const { name, revision } of browsers) {
    if ((name === 'ffmpeg' || name === 'winldd') && /^\d+$/.test(revision)) {
      rmSync(join(root, `${name}-${revision}`), { recursive: true, force: true });
    }
  }
  writeFileSync(join(root, 'SOURCE'), shellInfo(platform, arch).source);
}

/** Verify the files electron-builder actually copied, before signing. */
export function verifyMediaNotices(runtime, platform, arch) {
  const ffmpeg = join(runtime, 'ffmpeg');
  if (ffmpegDownloadable(platform, arch)) {
    if (!ffmpegIn(ffmpeg, platform)) throw new Error(`Missing FFmpeg tools in ${ffmpeg}`);
    requireOriginal(join(ffmpeg, 'LICENSE'), GPL3);
    if (platform === 'win32') requireOriginal(join(ffmpeg, 'README'), GYAN_README);
    if (readFileSync(join(ffmpeg, 'SOURCE'), 'utf8') !== sourceNote(`${platform}-${arch}`)) {
      throw new Error(`Incorrect FFmpeg source notice in ${ffmpeg}`);
    }
  } else if (existsSync(ffmpeg)) {
    throw new Error(`Unexpected FFmpeg distribution for ${platform}-${arch}`);
  }

  const root = join(runtime, 'ms-playwright');
  const { directory, folder, source } = shellInfo(platform, arch);
  const extra = readdirSync(root).find(name => name !== directory && name !== 'SOURCE' && !name.startsWith('.'));
  if (extra) throw new Error(`Unexpected browser runtime ${extra} in ${root}`);
  if (readFileSync(join(root, 'SOURCE'), 'utf8') !== source) throw new Error(`Incorrect browser source notice in ${root}`);
  const browser = join(root, directory, folder);
  const executable = join(browser, platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
  if (!statSync(executable).size) throw new Error(`Empty browser executable in ${browser}`);
  requireOriginal(join(browser, 'ABOUT'), platform === 'win32'
    ? '122b32f3ee3f1e8d65c774f5257fc6cc2127b666148ced0ce2efa3ea57e1d93c'
    : '34d078ce3003087a8374e7c6156fda374769b8047d6ddaf419d66414aa48edfb');
  requireOriginal(join(browser, 'LICENSE.headless_shell'), SHELL.license[platform]);
}

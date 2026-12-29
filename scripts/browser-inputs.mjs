/**
 * Public sources behind the desktop's two Chromium versions. The Gitiles
 * +archive endpoint stamps entries at request time, so use a pinned Git tree
 * and a reproducible uncompressed git archive for the Chromium FFmpeg fork.
 * Only release tooling imports this manifest. No desktop or CLI startup I/O.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, createReadStream, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const electron = 'deaded07eebdfe9a3737884933b1acbe65971f64';
const chromium = '46876a0c2df3492ed67a8846950ba6d37170b58c';
const shell = 'f842f52ef39fd97b449eb27cff414bf05a98ddce';
const fork = '9db86ce5b5b454dfc96c435f9f0723012980c37f';
const tree = '92494155280ad804b8f3da29425fb0b32b6c27e4';

const git = Object.freeze({
  repo: 'https://chromium.googlesource.com/chromium/third_party/ffmpeg',
  commit: fork, tree, prefix: `chromium-ffmpeg-${fork}/`,
});

function file(name, url, size, sha256) {
  return Object.freeze({ name, url, size, sha256 });
}

function chromiumFile(commit, path, size, sha256) {
  const version = commit === chromium ? '156.0.8078.100' : '156.0.8078.4';
  return file(`chromium-${version}-${path.replaceAll('/', '-')}`,
    `https://raw.githubusercontent.com/chromium/chromium/${commit}/${path}`, size, sha256);
}

export const browserInputs = Object.freeze([
  file('chromium-156.0.8078.4.tar.xz',
    'https://commondatastorage.googleapis.com/chromium-browser-official/chromium-156.0.8078.4.tar.xz',
    4425918000, '9e3d70358ca09089c8743563ba4594af4bc995bfe7958ad51b7e20c2d2dbdf15'),
  file(`chromium-${chromium}.tar.gz`, `https://codeload.github.com/chromium/chromium/tar.gz/${chromium}`,
    1463211174, '2a3d9b9bd15d300c109c1926c2599dd18330f363c6af1cae8e48a03e94d12dcd'),
  file('electron-45.4.1-source.tar.gz', `https://codeload.github.com/electron/electron/tar.gz/${electron}`,
    20974409, '519bb0efb9839d1de7108fb70882937ff846e58fd07b26c774cb4cfffb924be0'),
  file('electron-45.4.1-SHASUMS256.txt', 'https://github.com/electron/electron/releases/download/v45.4.1/SHASUMS256.txt',
    6740, 'a65788ca53fc87e70ed646027ea795cddd36a1c2660759f8ad0492f189833b94'),
  file('node-v24.22.3.tar.gz', 'https://nodejs.org/dist/v24.22.3/node-v24.22.3.tar.gz',
    115908057, '4690edccae352134bbe31d844b37898f2a28b2c3d67901d0112fb6c4996d556a'),
  file('node-v24.22.3-SHASUMS256.txt', 'https://nodejs.org/dist/v24.22.3/SHASUMS256.txt',
    3171, '06d17307d84ec057dd2783863f12cb228c9273f9424b330532e4e3699f5d47c9'),
  chromiumFile(chromium, 'DEPS', 192396, '8b7d2d2eb633f291a2fad63b481a7c421a12ef86b56ea0652f2d846b5022ce87'),
  chromiumFile(chromium, 'LICENSE', 1536, '368cca1106be99d39ecd32a38d8305585d802a475effb66380b91ffc9bcf709b'),
  chromiumFile(chromium, 'chrome/VERSION', 39, 'fb1c79055fb916bd1346e7b776034ef8b167e0963412f29406c2ea6e457facc3'),
  chromiumFile(chromium, 'build/config/chrome_build.gni', 4037, '8c2ab25d5ca26b7761ca9b6ab5830a6c8f9f25dbf2e9d7c0cc369329813c5978'),
  chromiumFile(chromium, 'tools/licenses/licenses.py', 56132, '21cf9a04d9330b957950438c2e1c470153bc8c4c522b7db9997c8149199c2007'),
  chromiumFile(shell, 'DEPS', 192396, '9714c150433557b40e0544c35cf951e218e1567679542f5f2ba825c8aabc0b8b'),
  chromiumFile(shell, 'LICENSE', 1536, '368cca1106be99d39ecd32a38d8305585d802a475effb66380b91ffc9bcf709b'),
  chromiumFile(shell, 'chrome/VERSION', 37, '0ce78632cda7632401ceef0fa0b0b06f7bae89bb70325d46ab6f20b9d276ab5d'),
  chromiumFile(shell, 'build/config/chrome_build.gni', 4037, '8c2ab25d5ca26b7761ca9b6ab5830a6c8f9f25dbf2e9d7c0cc369329813c5978'),
  chromiumFile(shell, 'tools/licenses/licenses.py', 56132, '21cf9a04d9330b957950438c2e1c470153bc8c4c522b7db9997c8149199c2007'),
  chromiumFile(shell, 'headless/BUILD.gn', 27387, 'b9854d039a975015fe84f410c698f5a3f71e25c06d69c9a84fc472c441ffae8a'),
  Object.freeze({
    ...file('chromium-ffmpeg-9db86ce5.tar', `${git.repo}/+/${fork}/`,
      106700800, '2e223572aae6fb6d5b18afe52cf8dd61a0a98036bfde99649774bf161670031f'),
    git,
  }),
]);

export const browserGaps = Object.freeze([
  'The two public Chromium source archives are retained. Fetch additional repositories from DEPS, build tools and toolchains separately using ELECTRON-SOURCE.txt.',
  'Google Chrome Headless Shell is an upstream binary. Public Chromium sources do not establish redistribution permission or reproduce private build inputs.',
]);

/** A new runtime pin requires a matching set of source records. */
export function verifyBrowserPins(electronVersion, shellVersion, nodeVersion) {
  if (electronVersion !== '45.4.1' || shellVersion !== '156.0.8078.4' || nodeVersion !== '24.22.3') {
    throw Error('Review the browser, Electron, embedded FFmpeg and Node sources in browser-inputs.mjs before packaging.');
  }
}

/** Write only the exact fork archive above. Never accept Git arguments from a downloaded manifest. */
export async function fetchBrowserGitInput(item, outputFile) {
  const pinned = browserInputs.find(input => input.git);
  if (item.name !== pinned.name || item.sha256 !== pinned.sha256 || item.git?.commit !== fork ||
      item.git.repo !== git.repo || item.git.tree !== tree || item.git.prefix !== git.prefix) {
    throw Error('Unknown Chromium FFmpeg source revision');
  }
  const work = mkdtempSync(join(tmpdir(), 'openfilm-chromium-ffmpeg-'));
  const archive = join(work, pinned.name);
  // Calls from a Git hook may inherit GIT_DIR and point at the caller's repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const run = (...args) => execFileSync('git', args, {
    cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, GIT_TERMINAL_PROMPT: '0' }, timeout: 180_000,
  });
  try {
    run('init', '--quiet', '--bare', '--object-format=sha1');
    run('-c', 'protocol.version=2', 'fetch', '--no-tags', '--depth=1', git.repo, fork);
    if (run('rev-parse', 'FETCH_HEAD^{tree}').trim() !== tree) throw Error('Unexpected Chromium FFmpeg tree');
    run('-c', 'tar.umask=0002', '-c', 'core.autocrlf=false', 'archive', '--format=tar',
      '--prefix=' + git.prefix, '--output=' + archive, fork);
    const hash = createHash('sha256');
    for await (const block of createReadStream(archive)) hash.update(block);
    if (statSync(archive).size !== pinned.size || hash.digest('hex') !== pinned.sha256) {
      throw Error('Chromium FFmpeg archive differs from the reviewed git archive');
    }
    copyFileSync(archive, outputFile, constants.COPYFILE_EXCL);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

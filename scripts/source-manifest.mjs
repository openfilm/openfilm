/** The public inventory is also the allow-list for copying retained source material. */
import { readFileSync } from 'node:fs';
import { browserGaps, browserInputs, verifyBrowserPins } from './browser-inputs.mjs';
import { editorInputs, verifyEditorPins } from './check-editor-sources.mjs';
import { ffmpegGaps, ffmpegInputs } from './ffmpeg-inputs.mjs';
import { validateInput } from './source-download.mjs';
import { NODE_VERSION } from '../apps/desktop/scripts/bundled-node.mjs';
import { shellInfo } from '../apps/desktop/scripts/media-notices.mjs';
import { ffmpegAssets, ffmpegDownloadable } from '../apps/desktop/src/ffmpeg-runtime.mjs';

const desktop = JSON.parse(readFileSync(new URL('../apps/desktop/package.json', import.meta.url)));
export const desktopTargets = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64', 'win32-arm64'];

export function sourceManifest(targets = desktopTargets, electron = desktop.devDependencies.electron.replace(/^\^/, '')) {
  verifyEditorPins();
  const files = new Map();
  const targetsInfo = {};
  function add(folder, item) {
    validateInput(item);
    const path = folder + '/' + item.file;
    const key = path.toLowerCase();
    const entry = { path, ...item };
    if (files.has(key) && JSON.stringify(files.get(key)) !== JSON.stringify(entry)) throw Error('Ambiguous source file: ' + path);
    files.set(key, entry);
    return path;
  }
  const editor = editorInputs.map(item => add('editor', item));
  const browser = targets.length ? browserInputs.map(item => add('browser-inputs', { file: item.name, ...item })) : [];
  for (const target of targets) {
    if (!desktopTargets.includes(target) || targetsInfo[target]) throw Error('Unexpected source target: ' + target);
    const [platform, arch] = target.split('-');
    const info = shellInfo(platform, arch);
    verifyBrowserPins(electron, info.version, NODE_VERSION);
    const bundled = ffmpegDownloadable(platform, arch);
    targetsInfo[target] = {
      shell: info.version, browserTreeSha256: info.filesDigest,
      ffmpegDownloads: bundled ? ffmpegAssets(target).map(({ url, sha256 }) => ({ url, sha256 })) : [],
      ffmpegSources: bundled ? ffmpegInputs(target).map(item => add('ff-inputs', item)) : [],
      review: bundled ? ffmpegGaps(target) : [],
    };
  }
  return {
    format: 1, editor,
    ...(targets.length ? { electron, node: NODE_VERSION, browser, browserReview: browserGaps, targets: targetsInfo } : {}),
    files: [...files.values()],
  };
}

export const serializeManifest = manifest => JSON.stringify(manifest, null, 2) + '\n';

/** Shared checks for the npm archive and the copy of OpenFilm inside app.asar. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { VISION_MODELS } from '../packages/openfilm/src/vision-models.mjs';
import { noticesFile, verifyStudioNotices } from './third-party.mjs';

const repo = join(import.meta.dirname, '..');
const pkg = join(repo, 'packages/openfilm');
const editor = 'studio/ui/dist/' + noticesFile;
const folder = 'models/vision/licenses';

// The model manifest is the source of required notices. Directory enumeration
// alone would silently stop checking any license deleted from the checkout.
export function modelNotices(models, files) {
  const names = new Set(files.filter((file) => file.endsWith('.txt')));
  for (const [model, { license }] of Object.entries(models)) {
    switch (model) {
      case 'person.tflite':
      case 'face.task':
      case 'face-regions.tflite': names.add('MediaPipe-LICENSE.txt'); break;
      case 'portrait.onnx': names.add('MODNet-LICENSE.txt'); break;
      case 'subject.onnx': names.add('BiRefNet-LICENSE.txt'); break;
      case 'refine.onnx': names.add('ViTMatte-MIT.txt'); break;
      case 'face-parse.onnx': names.add('face-parsing-MIT.txt'); break;
      default:
        // LaMa and SAM 2 use the unmodified Apache 2.0 text also shipped with MODNet.
        if (model !== 'lama.onnx' && !model.startsWith('sam2-')) throw Error('Review model notices for ' + model);
        names.add('MODNet-LICENSE.txt');
    }
    const expected = model === 'subject.onnx' || model === 'face-parse.onnx' ? 'MIT' : 'Apache-2.0';
    if (license !== expected) throw Error('Review model license for ' + model);
  }
  return [...names].sort().map((name) => folder + '/' + name);
}

export function packageNoticePaths() {
  return [
    'LICENSE', 'THIRD_PARTY_NOTICES.md', 'src/native-grade/NOTICE.txt', 'library/LICENSE.md',
    'plugins/sound/RNNOISE-LICENSE.txt', 'licenses/SOURCES.md', 'licenses/EDITOR_SOURCES.json',
    ...modelNotices(VISION_MODELS, readdirSync(join(pkg, folder))),
    ...['SmileySans', 'ZCOOLKuaiLe'].map((font) => 'library/text/text/files/fonts/' + font + '-OFL.txt'),
    editor,
  ];
}

export function verifyPackageNotices(read, editorDist = join(pkg, 'studio/ui/dist')) {
  const packed = JSON.parse(read('package.json')?.toString('utf8') ?? 'null');
  const local = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  if (packed?.name !== 'openfilm' || packed.license !== 'MIT' || packed.version !== local.version) {
    throw Error('Review packaged OpenFilm identity and license');
  }
  if (!isDeepStrictEqual(packed.dependencies, local.dependencies) ||
      ['optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies']
        .some(key => packed[key] === true || Object.keys(packed[key] ?? {}).length)) {
    throw Error('Review packaged dependency declarations and notices');
  }
  for (const file of packageNoticePaths()) {
    const source = file === 'LICENSE' || file.startsWith('plugins/') ? repo : pkg;
    const original = readFileSync(file === editor ? join(editorDist, noticesFile) : join(source, file));
    const bytes = read(file);
    if (!bytes?.length) throw Error('Missing notice ' + file);
    if (!bytes.equals(original)) throw Error('Modified notice ' + file);
    if (file === 'THIRD_PARTY_NOTICES.md') {
      const builder = readFileSync(join(pkg, 'scripts/build-grade.py'), 'utf8');
      const headers = /^HEADERS\s*=\s*['"]([a-f0-9]{40})['"]/m.exec(builder)?.[1];
      if (!headers || !bytes.includes('https://github.com/FFmpeg/nv-codec-headers/tree/' + headers)) {
        throw Error('Review Windows grading helper header notices and source revision');
      }
      for (const marker of ['licenses/SOURCES.md', 'licenses/EDITOR_SOURCES.json', 'src/native-grade/NOTICE.txt',
        'plugins/sound/RNNOISE-LICENSE.txt', noticesFile]) {
        if (!bytes.includes(marker)) throw Error('Missing notice reference ' + marker);
      }
    }
    if (file === editor) verifyStudioNotices(bytes.toString('utf8'));
  }
}

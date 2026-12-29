/** Release gate for the editable BlockNote and ELK sources. Runs before dependencies are installed. */
import { readFileSync } from 'node:fs';
import { validateInput, verifyDownload } from './source-download.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
export const editorInputs = JSON.parse(read('packages/openfilm/licenses/EDITOR_SOURCES.json'));

// These source commits were reviewed against the matching published npm versions.
// The @blocknote/core tarball alone omits the editable TypeScript.
const blockVersion = '0.57.0';
const elkVersion = '0.12.2';
const repositories = [
  ['BlockNote', 'TypeCellOS/BlockNote', '37614ab348dcc7faa830a9a88437b37197a2162d', '/packages/core/src'],
  ['elkjs', 'kieler/elkjs', '4ef2a1def157aab8a5ba6ae0807f888c982f8f7d', ''],
  ['elk', 'eclipse-elk/elk', 'cd287dc28adc79628ebaaee93d4e47b9e54f4622', ''],
];
const modules = ['core', 'react', 'mantine', 'code-block'];

export function verifyEditorPins({
  inputs = editorInputs,
  guide = read('packages/openfilm/licenses/SOURCES.md'),
  manifest = JSON.parse(read('packages/openfilm/package.json')),
  lock = read('pnpm-lock.yaml'),
} = {}) {
  const section = guide.split('## Editable source')[1]?.split('## Manually included')[0] ?? '';
  const links = new Set([...section.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((match) => match[1]));
  if (!section.includes('version ' + blockVersion) || !section.includes('elkjs ' + elkVersion) ||
      !links.has('https://github.com/kieler/elkjs/releases/tag/' + elkVersion)) {
    throw Error('Review the BlockNote and ELK versions in the source guide');
  }
  // Match package keys only, ignoring pnpm peer suffixes under snapshots.
  const versions = new Set([...lock.matchAll(/^  '?((?:@blocknote\/[\w-]+|elkjs)@[^'\s(]+)'?:\r?$/gm)].map(m => m[1]));
  const expected = ['elkjs@' + elkVersion, ...modules.map(name => '@blocknote/' + name + '@' + blockVersion)];
  if (versions.size !== expected.length || expected.some(id => !versions.has(id))) {
    throw Error('Review the locked BlockNote and ELK versions');
  }
  if (!Array.isArray(inputs) || inputs.length !== repositories.length + modules.length) {
    throw Error('Incomplete editor source inventory');
  }
  const archives = new Map(inputs.map(item => [item.component, item]));
  function verify(component, revision, file, url, link) {
    const archive = archives.get(component);
    if (!archive || archive.revision !== revision || archive.file !== file || archive.url !== url) {
      throw Error('Review editor source pin for ' + component);
    }
    validateInput(archive);
    if (link && !links.has(link)) throw Error('Missing editable source link for ' + component);
  }
  for (const [component, repo, revision, path] of repositories) {
    verify(component, revision, component + '-' + revision + '.tar.gz',
      'https://codeload.github.com/' + repo + '/tar.gz/' + revision,
      'https://github.com/' + repo + '/tree/' + revision + path);
  }
  for (const name of modules) {
    const component = '@blocknote/' + name;
    if (manifest.devDependencies?.[component] !== blockVersion) throw Error('Review the package version of ' + component);
    const filename = name + '-' + blockVersion + '.tgz';
    const url = 'https://registry.npmjs.org/' + component + '/-/' + filename;
    verify(component, blockVersion, 'blocknote-' + filename, url, name === 'core' ? null : url);
  }
}

export async function checkEditorSources() {
  verifyEditorPins();
  for (const item of editorInputs) await verifyDownload(item);
  console.log('Verified ' + editorInputs.length + ' BlockNote and ELK archive sizes and SHA-256 digests.');
}

if (import.meta.main) await checkEditorSources();

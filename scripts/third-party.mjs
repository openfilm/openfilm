/** Collect what Rollup actually bundles, plus the CLI's runtime dependencies.
 * No registry access at build time. A new license, missing text or a version change
 * affecting a manual source offer has to be reviewed before distribution. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const noticesFile = 'THIRD_PARTY_LICENSES.txt';
const text = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim();
const manifest = (dir) => JSON.parse(text(join(dir, 'package.json')));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const licenseFile = /^(?:licen[cs]es?|copying|copyright|notice[s]?|third[ _-]?party[ _-]?(?:notices?|licen[cs]es?)|ofl)(?:[-_.](?:MIT|MPL|APACHE|BSD|ISC|GPL))?(?:\.(?:md|txt|markdown|rst|html))?$/i;
const reviewed = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'Unlicense',
  '0BSD', 'BlueOak-1.0.0', 'Python-2.0', 'OFL-1.1']);
const options = {
  'elkjs@0.12.2': ['EPL-2.0 OR GPL-3.0-or-later', 'EPL-2.0'],
  'dompurify@3.5.1': ['(MPL-2.0 OR Apache-2.0)', 'Apache-2.0'],
  'jszip@3.10.2': ['(MIT OR GPL-3.0-or-later)', 'MIT'],
  'node-forge@1.5.0': ['(BSD-3-Clause OR GPL-2.0)', 'BSD-3-Clause'],
  '@anthropic-ai/claude-agent-sdk@0.3.280': ['SEE LICENSE IN README.md', 'Anthropic terms (see LICENSE.md)'],
};
const blocknote = ['core', 'mantine', 'react', 'code-block'].map((pkg) => '@blocknote/' + pkg + '@0.57.0');

// Versions here are intentional. These packages omit license files or need extra notices.
function supplements(id) {
  switch (id) {
    case 'marked-alert@2.1.2':
    case 'marked-footnote@1.4.0': return ['Marked-extensions-MIT'];
    case 'lucide-react@0.469.0': return ['Feather-MIT'];
    case 'katex@0.18.10': return ['KaTeX-fonts-OFL'];
    case 'onnxruntime-web@1.31.1':
    case 'onnxruntime-common@1.31.1': return ['ONNXRuntime-MIT', 'ONNXRuntime-ThirdPartyNotices'];
    case 'guid-typescript@1.0.9': return ['Guid-ISC'];
    case 'standardwebhooks@1.1.1': return ['Standard-Webhooks-MIT'];
    case 'proxy-agent-negotiate@1.1.0': return ['Proxy-Agent-Negotiate-MIT'];
    case 'lazy-val@1.0.5': return ['Supplemental-MIT'];
    case '@openai/codex@0.156.1': return ['Apache-2.0', 'Codex-NOTICE', 'Supplemental-MIT'];
    case '@mediapipe/tasks-vision@1.2.2':
    case '@aws-sdk/credential-provider-http@3.972.74':
    case '@aws-sdk/credential-provider-login@3.972.79':
    case '@aws-sdk/nested-clients@3.997.46': return ['Apache-2.0'];
    default: return /^@earendil-works\/(chord|pi-(agent-core|ai|codemode|coding-agent|mcp|telemetry|tui))@1\.1\.0$/.test(id) ? ['Pi-MIT'] : [];
  }
}

function licenseName(pkg, id) {
  if (id === 'khroma@2.1.0' && !pkg.license) return 'MIT'; // upstream "license" file
  if (blocknote.includes(id) && pkg.license === 'MPL-2.0') return pkg.license;
  if (options[id] && options[id][0] === pkg.license) return options[id][1];
  if (!reviewed.has(pkg.license)) throw Error('Review license for ' + id + ': ' + pkg.license);
  return pkg.license;
}

function supplemental(root, name) {
  return name === 'Apache-2.0' ? text(join(root, 'models/vision/licenses/MODNet-LICENSE.txt'))
    : text(join(root, 'licenses', name + '.txt'));
}

function documents(root, dir, id) {
  const files = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && licenseFile.test(f.name)).map((f) => f.name);
  if ((id.startsWith('lucide-react@') || id.startsWith('katex@')) && !files.includes('LICENSE')) {
    throw Error('Missing primary license for ' + id);
  }
  if (id === '@blocknote/core@0.57.0' && !files.includes('NOTICE.txt')) throw Error('Missing emoji and CLDR notice');
  if (id === 'mermaid@12.4.1' && !files.includes('THIRD_PARTY_NOTICES')) throw Error('Missing Mermaid notices');
  if (id.startsWith('playwright-core@')) {
    for (const required of ['LICENSE', 'ThirdPartyNotices.txt', 'NOTICE']) {
      if (!files.includes(required)) throw Error('Missing ' + id + ' ' + required);
    }
    for (const file of readdirSync(join(dir, 'lib'), { recursive: true })) {
      if (file.endsWith('.LICENSE')) files.push('lib/' + file.replaceAll('\\', '/'));
    }
  }
  const docs = files.sort().map((file) => [file, text(join(dir, file))]);
  if (id === 'data-uri-to-buffer@4.0.1') {
    const readme = text(join(dir, 'README.md'));
    const at = readme.indexOf('(The MIT License)');
    if (at < 0) throw Error('Missing MIT license in ' + id);
    docs.push(['README.md (license)', readme.slice(at)]);
  }
  for (const name of supplements(id)) docs.push([name + '.txt', supplemental(root, name)]);
  if (!docs.some(([name]) => !/notice|third.party|copyright/i.test(name))) throw Error('Missing license for ' + id);
  return docs;
}

const packageId = ({ name, version }) => name + '@' + version;
const idsOf = (dirs) => new Set([...dirs].map(dir => packageId(manifest(dir))));
const tarball = ({ name, version }) => 'https://registry.npmjs.org/' + name + '/-/' + basename(name) + '-' + version + '.tgz';

export function packageLicenses(root, dirs, scopes) {
  const catalog = new Map();
  const index = new Map();
  for (const dir of dirs) {
    const pkg = manifest(dir);
    const id = packageId(pkg);
    const license = licenseName(pkg, id);
    const docs = documents(root, dir, id);
    const entries = docs.map(([file, body]) => {
      if (body.length < 50) throw Error('Empty license or notice in ' + id + ' ' + file);
      const hash = sha(body);
      catalog.set(hash, body);
      return '  ' + file + '  sha256:' + hash;
    });
    const owner = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
    const usage = scopes && [scopes.bundle.has(id) && 'UI bundle', scopes.runtime.has(id) && 'npm dependency'].filter(Boolean);
    const record = [
      id + ' | ' + license,
      ...(usage ? ['  Included in: ' + usage.join(', ')] : []),
      ...(owner ? ['  Author (npm metadata): ' + owner] : []),
      '  ' + tarball(pkg),
      ...entries,
    ].join('\n');
    if (index.has(id) && index.get(id) !== record) throw Error('Conflicting package notices for ' + id);
    index.set(id, record);
  }
  const list = [...index.keys()].sort().map((id) => index.get(id));
  const texts = [...catalog.keys()].sort().map((key) => '--- sha256:' + key + ' ---\n' + catalog.get(key));
  return 'Package index (' + index.size + ')\nEach digest identifies a full text below.\n\n' +
    list.join('\n\n') + '\n\n' + texts.join('\n\n') + '\n';
}

// Hash references alone cannot detect a deleted record when packages share
// license texts. Check the catalog count and the separate dependency tree.
export function checkStudioIndex(index, runtime, target) {
  const header = /^Package index \((\d+)\)\nEach digest identifies a full text below\.\n\n/m;
  const match = header.exec(index);
  if (!match) throw Error('Missing package index');
  const records = index.slice(match.index + match[0].length).trim().split('\n\n');
  if (records.length !== Number(match[1])) throw Error('Wrong package index count');
  const found = new Set();
  const dependencies = new Set(runtime);
  const ui = new Map();
  for (const entry of records) {
    const [line, usage] = entry.split('\n');
    const [id, license] = line.split(' | ');
    const split = id.lastIndexOf('@');
    const pkg = { name: id.slice(0, split), version: id.slice(split + 1) };
    if (split < 1 || found.has(id) || !license || line !== id + ' | ' + license ||
        !entry.includes('\n  ' + tarball(pkg) + '\n') || !/  sha256:[a-f0-9]{64}$/m.test(entry)) {
      throw Error('Invalid package record for ' + id);
    }
    found.add(id);
    const labels = dependencies.delete(id) ? ['npm dependency', 'UI bundle, npm dependency'] : ['UI bundle'];
    if (!labels.some(label => usage === '  Included in: ' + label)) throw Error('Incorrect distribution scope for ' + id);
    if (usage.startsWith('  Included in: UI bundle')) {
      const hashes = [...entry.matchAll(/  sha256:([a-f0-9]{64})$/gm)].map(m => m[1]);
      ui.set(id, [id, license, hashes.join(',')].join('\t'));
    }
  }
  if (dependencies.size) throw Error('Missing runtime notice for ' + [...dependencies][0]);
  if (target) checkUiNotices(ui, target);
}

// An omission in the collector itself can produce a perfectly self-consistent
// catalog. Keep the reviewed UI inputs separate from the generated file. The
// target comes from the caller, never from the presence of an optional entry.
function checkUiNotices(ui, target) {
  if (!['studio', 'shell'].includes(target)) throw Error('Unknown UI target ' + target);
  const rows = text(join(import.meta.dirname, 'ui-notices.tsv')).split('\n').slice(1);
  const changes = [];
  for (const row of rows) {
    const [scope, id] = row.split('\t');
    if (!['both', 'studio', 'shell'].includes(scope) || !id) throw Error('Invalid reviewed UI notice: ' + row);
    if (scope !== 'both' && scope !== target) continue;
    if (!ui.has(id)) changes.push('Missing UI notice for ' + id);
    else if (ui.get(id) !== row.slice(scope.length + 1)) changes.push('Changed: ' + ui.get(id));
    ui.delete(id);
  }
  for (const entry of ui.values()) changes.push('New: ' + entry);
  if (changes.length) throw Error('Review ' + target + ' dependencies and scripts/ui-notices.tsv:\n' + changes.join('\n'));
}

// Resolve dependencies in the installed pnpm tree, including packages that block
// require.resolve(".../package.json") through their exports map.
export function runtimePackages(root) {
  const found = new Set();
  function visit(dir) {
    for (const name of Object.keys(manifest(dir).dependencies ?? {})) {
      let at = dir;
      while (!existsSync(join(at, 'node_modules', name, 'package.json'))) {
        if (dirname(at) === at) throw Error('Missing production dependency ' + name);
        at = dirname(at);
      }
      const pkg = realpathSync(join(at, 'node_modules', name));
      if (!found.has(pkg)) { found.add(pkg); visit(pkg); }
    }
  }
  visit(root);
  return found;
}

export function bundlePackages(base, bundle, included = []) {
  const dirs = new Set();
  const modules = new Set(included);
  for (const part of Object.values(bundle)) {
    const ids = part.type === 'chunk' ? Object.keys(part.modules) : part.originalFileNames;
    for (const id of ids ?? []) modules.add(id);
  }
  for (const id of modules) {
    // Also handle CommonJS proxies, Vite URL imports and relative originalFileNames for fonts.
    const file = resolve(base, id.replace(/^\0+/, '').split('?')[0]).replaceAll('\\', '/');
    const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)/.exec(file);
    if (!match) continue;
    if (!existsSync(join(match[1], 'package.json'))) throw Error('Cannot identify bundled dependency ' + id);
    dirs.add(match[1]);
  }
  return dirs;
}

function supplementalCredits(root) {
  if (sha(text(join(root, 'library/local-models.json'))) !== '06ab0dc6c0f33519f80facc80f595efe03705b5e8339792f955d571a679925d2') {
    throw Error('Review local model downloads, runtime licenses and sources for the changed manifest');
  }
  const lock = readFileSync(join(root, 'rust/preview/Cargo.lock'), 'utf8').replaceAll('\r\n', '\n');
  if (sha(lock) !== 'b709521ae211badbcead9dd80247a88acc7f35ca5c902300ca3e2ca50a074814') {
    throw Error('Review the Windows preview crate licenses against the new Cargo.lock');
  }
  const crates = lock.split('[[package]]').slice(1)
    .map((s) => /name = "(.+)"\nversion = "(.+)"/.exec(s)).filter((m) => m[1] !== 'openfilm-preview');
  const crateTerms = supplemental(root, 'Windows-preview-crates');
  for (const [, name] of crates) {
    if (!crateTerms.toLowerCase().includes(name + '-license-mit')) throw Error('Review native license for ' + name);
  }
  return [
    text(join(root, 'licenses/SOURCES.md')),
    'Windows preview build inventory\n' + crates.map(([, n, v]) => 'https://crates.io/crates/' + n + '/' + v).join('\n'),
    ...['FunASR-v1.1', 'Whisper-MIT', 'HuggingFace-Jinja-MIT', 'LobeHub-MIT', 'AtomCode-MIT', 'Simple-Icons-CC0', 'Remix-Apache',
      'OpenCut-MIT', 'Tailwind-MIT', 'Rust-MIT', 'Windows-preview-crates']
      .map((name) => name + '\n' + supplemental(root, name)),
  ].join('\n\n');
}

export function verifyStudioNotices(contents, root = join(import.meta.dirname, '../packages/openfilm'), target = 'studio') {
  // Check that every indexed reference resolves to exactly the text hashed by the collector.
  const [index, ...sections] = contents.trimEnd().split(/^--- sha256:([a-f0-9]{64}) ---\n/m);
  const wanted = new Set([...index.matchAll(/  sha256:([a-f0-9]{64})$/gm)].map((m) => m[1]));
  if (!wanted.size) throw Error('Missing third-party license index');
  for (let i = 0; i < sections.length; i += 2) {
    if (!wanted.delete(sections[i]) || sha(sections[i + 1].trim()) !== sections[i]) throw Error('Corrupt license text ' + sections[i]);
  }
  if (wanted.size) throw Error('Missing indexed license ' + [...wanted][0]);
  if (!index.startsWith(supplementalCredits(root) + '\n\nPackage index (')) throw Error('Missing or stale source guide or supplemental notices');
  const runtime = runtimePackages(root);
  checkStudioIndex(index, idsOf(runtime), target);
  // Runtime-only packages have no UI inventory. Check the license attachments
  // against the installed dependency tree, even when multiple packages share a text.
  const records = new Set(index.trimEnd().split('\n\n').map(entry => entry.replace(/^  Included in: .*\n/m, '')));
  const installed = packageLicenses(root, runtime).split('--- sha256:')[0].trimEnd().split('\n\n').slice(1);
  for (const record of installed) {
    if (!records.has(record)) throw Error('Changed runtime notice for ' + record.split(' | ')[0]);
  }
  for (const id of [...blocknote, 'elkjs@0.12.2', 'lucide-react@0.469.0', 'katex@0.18.10', 'mammoth@1.13.0',
    'mermaid@12.4.1', '@fontsource-variable/inter@5.3.0', 'dompurify@3.5.1', 'hls.js@1.7.4']) {
    if (!contents.includes('\n' + id + ' | ')) throw Error('Missing reviewed dependency ' + id);
  }
  for (const marker of ['Cole Bemis', 'Permission to use, copy, modify, and/or distribute', '2023 LobeHub',
    'FunASR Model Open Source License Agreement', '2022 OpenAI', '2023 Hugging Face', 'SenseVoiceSmall',
    'Khan Academy', 'KaTeX_Main', 'Michael Williamson', 'Miles Johnson', 'Cal Henderson', 'Unicode License V3',
    'Knut Sveidqvist', 'Mozilla Public License Version 2.0', 'Eclipse Public License - v 2.0',
    '37614ab348dcc7faa830a9a88437b37197a2162d', '4ef2a1def157aab8a5ba6ae0807f888c982f8f7d',
    'cd287dc28adc79628ebaaee93d4e47b9e54f4622', 'Windows-preview-crates', 'SIL OPEN FONT LICENSE Version 1.1']) {
    if (!contents.includes(marker)) throw Error('Missing notice: ' + marker);
  }
}

/** A Rollup output plugin shared by Studio and the desktop shell. */
export function thirdPartyNotices(base, root, target = 'studio') {
  return {
    name: 'openfilm-third-party-notices',
    generateBundle(_options, bundle) {
      // Rollup's module graph is independent of chunk.modules and covers
      // included modules that a transform might remove from the output map.
      const included = [...this.getModuleIds()].filter(id => this.getModuleInfo(id)?.isIncluded);
      const deps = bundlePackages(base, bundle, included);
      const runtime = runtimePackages(root);
      const scopes = { bundle: idsOf(deps), runtime: idsOf(runtime) };
      for (const dir of runtime) deps.add(dir);
      const source = supplementalCredits(root) + '\n\n' + packageLicenses(root, deps, scopes);
      verifyStudioNotices(source, root, target);
      this.emitFile({ type: 'asset', fileName: noticesFile, source });
    },
  };
}

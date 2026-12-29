// The compositor for any graphics chip (rust/compose), for Windows x64, and the notices of the libraries in it. The one
// shipped is in the repository, built on Windows with Rust MSVC and Visual Studio Build Tools: build it again whenever
// rust/compose changes, and commit it with rust/compose/built.json, which says what it was built from.
// Use --out-dir DIR to verify a rebuild without replacing it. Elsewhere Rust's own linker makes one to try there
// (rustup target add x86_64-pc-windows-gnullvm), with parts of the MinGW runtime in it whose notices are not here.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { built, crate, shipped, sourceHash, sha256 } from './compose-source.mjs';

const { values } = parseArgs({ options: { 'out-dir': { type: 'string' } } });
const destination = resolve(values['out-dir'] ?? shipped);
const name = 'openfilm-compose.exe';
const windows = process.platform === 'win32', target = windows ? 'x86_64-pc-windows-msvc' : 'x86_64-pc-windows-gnullvm';
if (!windows && !values['out-dir']) throw new Error('The program shipped is built on Windows. Say where this one goes: --out-dir DIR');

/** What the libraries in the program ask to be passed on with it: each text once, under the names of those it is of. */
function notices() {
  const { packages, resolve: graph } = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', target],
    { cwd: crate, encoding: 'utf8', maxBuffer: 2 ** 28, windowsHide: true }));
  const known = new Map(packages.map((p) => [p.id, p])), nodes = new Map(graph.nodes.map((n) => [n.id, n])), linked = new Set([graph.root]);
  for (const id of linked) for (const { pkg, dep_kinds } of nodes.get(id).deps) {
    // What only builds the others is not in it.
    if (dep_kinds.some((d) => d.kind === null) && !known.get(pkg).targets.some((t) => t.kind.includes('proc-macro'))) linked.add(pkg);
  }
  linked.delete(graph.root);
  const texts = new Map(), silent = ['The Rust standard library (MIT OR Apache-2.0)'];
  let apache = '';
  for (const { name, version, license, manifest_path } of [...linked].map((id) => known.get(id)).sort((a, b) => (a.name + a.version < b.name + b.version ? -1 : 1))) {
    const dir = dirname(manifest_path), files = readdirSync(dir).filter((f) => /^(?:licen[cs]e|copyright|notice)/i.test(f)).sort();
    const text = (f) => readFileSync(join(dir, f), 'utf8').replaceAll('\r\n', '\n').trim();
    const mit = files.find((f) => /mit/i.test(f)), plain = files.find((f) => /^license(?:\.md|\.txt)?$/i.test(f)), own = mit ?? plain;
    const said = [...new Set([own, ...files.filter((f) => /unicode|copyright|notice/i.test(f))])].filter(Boolean).map(text);
    apache ||= files.filter((f) => /apache/i.test(f)).map(text)[0] ?? '';
    if (said.length) for (const words of said) texts.set(words, [...(texts.get(words) ?? []), `${name} ${version}`]);
    else if (/Apache-2\.0/.test(license)) silent.push(`${name} ${version} (${license})`);
    else throw new Error(`${name} ${version}: no license of its own to pass on`);
  }
  const part = (names, text) => `${names.join('\n')}\n\n${text}\n`;
  return ['openfilm-compose.exe is a part of OpenFilm. These libraries are in it.\n', ...[...texts].map(([text, names]) => part(names, text)), part(silent, apache)]
    .join('\n' + '-'.repeat(80) + '\n\n');
}

const scratch = mkdtempSync(join(tmpdir(), 'openfilm-compose-build-'));
try {
  // Neither the time nor the folders of the computer it is built on are in it.
  const sysroot = execFileSync(process.env.RUSTC ?? 'rustc', ['--print', 'sysroot'], { encoding: 'utf8', windowsHide: true }).trim();
  const flags = [
    '-Ctarget-feature=+crt-static',
    ...(windows ? ['-Clink-arg=/Brepro'] : ['-Clinker=rust-lld', '-Clinker-flavor=ld.lld', '-Clink-self-contained=yes', '-Clink-arg=--no-insert-timestamp']),
    `--remap-path-prefix=${sysroot}=rust`,
    `--remap-path-prefix=${resolve(process.env.CARGO_HOME ?? join(homedir(), '.cargo'))}=cargo`,
    `--remap-path-prefix=${crate}=compose`,
    `--remap-path-prefix=${scratch}=target`,
  ];
  execFileSync('cargo', ['build', '--locked', '--release', '--target', target, '--target-dir', scratch], {
    cwd: crate, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, CARGO_INCREMENTAL: '0', CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
  });
  mkdirSync(destination, { recursive: true });
  copyFileSync(join(scratch, target, 'release', name), join(destination, name));
  writeFileSync(join(destination, 'NOTICE.txt'), notices());
  if (!values['out-dir']) {
    const of = file => sha256(readFileSync(join(destination, file)));
    const rustc = execFileSync(process.env.RUSTC ?? 'rustc', ['--version'], { encoding: 'utf8', windowsHide: true }).trim();
    writeFileSync(built, JSON.stringify({ rustc, source: sourceHash(), program: of(name), notices: of('NOTICE.txt') }, null, 2) + '\n');
  }
  console.log(`Built ${join(destination, name)}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

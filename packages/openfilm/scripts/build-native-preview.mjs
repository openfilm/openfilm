// Windows x64, Rust MSVC and Visual Studio Build Tools. Use --out-dir DIR
// to verify a rebuild without replacing the executable shipped with OpenFilm.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { 'out-dir': { type: 'string' } } });
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Building the native preview requires Windows x64.');
const root = join(import.meta.dirname, '..');
const crate = join(root, 'rust', 'preview');
const destination = resolve(values['out-dir'] ?? join(root, 'src', 'native-preview'));
const name = 'openfilm-preview.exe';
const target = 'x86_64-pc-windows-msvc';
const scratch = mkdtempSync(join(tmpdir(), 'openfilm-preview-build-'));
try {
  // Keep path strings in Rust diagnostics independent of the build machine.
  // Cargo's encoded flags preserve paths with spaces as individual arguments.
  const flags = [
    '-Ctarget-feature=+crt-static', '-Clink-arg=/Brepro',
    `--remap-path-prefix=${crate}=preview`,
    `--remap-path-prefix=${resolve(process.env.CARGO_HOME ?? join(homedir(), '.cargo'))}=cargo`,
    `--remap-path-prefix=${scratch}=target`,
  ];
  execFileSync('cargo', [
    'build', '--locked', '--release', '--target', target, '--target-dir', scratch, '--bin', 'openfilm-preview',
  ], {
    cwd: crate, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, CARGO_INCREMENTAL: '0', CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
  });
  mkdirSync(destination, { recursive: true });
  copyFileSync(join(scratch, target, 'release', name), join(destination, name));
  console.log(`Built ${join(destination, name)}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

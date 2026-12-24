// rustup target add wasm32-unknown-unknown
// On Windows x64 with MSVC Build Tools also build the Node-API module.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'openfilm-hevc-'));
function build(name, target, flags) {
  const output = join(scratch, name);
  execFileSync('rustc', [
    'rust/hevc-index.rs', '--edition=2024', '--target=' + target, '--crate-type=cdylib',
    '-C', 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols', ...flags,
    '-o', output,
  ], { cwd: root, stdio: 'inherit', windowsHide: true });
  copyFileSync(output, join(root, 'src', name));
}
try {
  build('hevc-index.wasm', 'wasm32-unknown-unknown', ['-C', 'link-arg=-zstack-size=32768']);
  if (process.platform === 'win32' && process.arch === 'x64' && !process.argv.includes('--wasm-only')) {
    build('hevc-index.win32-x64.node', 'x86_64-pc-windows-msvc', ['-C', 'target-feature=+crt-static', '-C', 'link-arg=/Brepro']);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

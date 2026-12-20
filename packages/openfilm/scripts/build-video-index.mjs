// rustup target add wasm32-unknown-unknown
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
execFileSync('rustc', [
  'rust/video-index.rs', '--edition=2024', '--target=wasm32-unknown-unknown', '--crate-type=cdylib',
  '-C', 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols', '-C', 'link-arg=-zstack-size=32768',
  '-o', 'src/video-index.wasm',
], { cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: 'inherit', windowsHide: true });

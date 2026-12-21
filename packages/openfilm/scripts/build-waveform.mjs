// rustup target add wasm32-unknown-unknown
// node packages/openfilm/scripts/build-waveform.mjs
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../', import.meta.url));
execFileSync('rustc', [
  'rust/waveform.rs', '--edition=2024', '--target=wasm32-unknown-unknown', '--crate-type=cdylib',
  '-C', 'target-feature=+simd128', '-C', 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols',
  '-C', 'link-arg=-zstack-size=16384', '-o', 'src/waveform.wasm',
], { cwd, stdio: 'inherit', windowsHide: true });

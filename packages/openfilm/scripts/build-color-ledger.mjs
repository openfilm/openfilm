// Build the helper for the same host that runs Studio. Only the executable goes into the CLI package.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLedgerBinary } from '../src/color-ledger-invoke.mjs';

const manifest = fileURLToPath(new URL('../../../crates/openfilm-color-ledger/Cargo.toml', import.meta.url));
const output = execFileSync('cargo', ['build', '--release', '--locked', '--manifest-path', manifest,
  '--message-format=json-render-diagnostics'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const binary = output.trim().split('\n').map(line => JSON.parse(line))
  .find(event => event.reason === 'compiler-artifact' && event.target.name === 'openfilm-color-ledger' && event.executable);
if (!binary) throw new Error('Cargo did not produce the color ledger executable');
if (process.env.OPENFILM_COLOR_LEDGER_BIN) throw new Error('Unset OPENFILM_COLOR_LEDGER_BIN before building the packaged helper');
const dest = resolveLedgerBinary();
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(binary.executable, dest);

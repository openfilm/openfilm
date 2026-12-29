// What the compositor for any graphics chip is built from, as one number. rust/compose/built.json says which the program in
// the package was built from, so that none is shipped of an older source (compose-source.test.mjs).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
export const crate = join(root, 'rust', 'compose');
/** Where the program in the package is, and what was said of it as it was built. */
export const shipped = join(root, 'src', 'native-compose'), built = join(crate, 'built.json');

/** @param {string | Buffer} bytes */
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const sourceHash = () => sha256(['Cargo.toml', 'Cargo.lock', ...readdirSync(join(crate, 'src')).sort().map(file => `src/${file}`)]
  .map(file => `${file} ${sha256(readFileSync(join(crate, file)))}\n`).join(''));

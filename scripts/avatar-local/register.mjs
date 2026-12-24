/** Register an already prepared local runtime without touching keys or model preferences. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const home = process.env.OPENFILM_SHARED_HOME || process.env.OPENFILM_HOME || join(homedir(), '.openfilm');
if (!process.argv[2]) throw new Error('Pass the absolute path to the prepared avatar runtime.');
const source = pathToFileURL(resolve(process.argv[2], 'provider.mjs')).href;
const { default: provider } = await import(source);
if (provider.id !== 'ditto-local' || !provider.ready()) throw new Error('Incomplete avatar runtime.');
const dir = join(home, 'providers', provider.id);
const path = join(dir, 'provider.mjs');
const code = 'export { default } from ' + JSON.stringify(source) + ';\n';
await mkdir(dir, { recursive: true });
try {
  await writeFile(path, code, { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST' || await readFile(path, 'utf8') !== code) throw error;
}
console.log('Registered', path);

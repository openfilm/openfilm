// A plugin someone made imports OpenFilm's public names as OpenFilm's own plugins do (internal/plugin-spec.md §17.1):
// in its server code in the plugin host, in a Node it starts and in an action run apart, `openfilm`, `openfilm/…` and `@openfilm/<library>` are the OpenFilm
// running it, though the plugin's folder has no node_modules naming them. The film library is a plugin's, so this is
// the product's test, not the kernel's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPluginHost } from '../../packages/openfilm/studio/server/plugin-host.mjs';

const RUNNER = fileURLToPath(new URL('../../packages/openfilm/src/action-run.mjs', import.meta.url));

test('an action run apart imports OpenFilm\'s public names as OpenFilm\'s own plugins\' do, though its folder has none', (t) => {
  /* outside this checkout, where no node_modules names openfilm */
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-action-run-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'act.mjs'), `import { HttpError, writeAtomic } from 'openfilm/plugin-server';
import * as film from '@openfilm/film';
export default async (input) => ({ ok: true, server: [typeof HttpError, typeof writeAtomic], film: Object.keys(film).length > 0, input });
`);
  const run = spawnSync(process.execPath, [RUNNER, join(root, 'act.mjs'), 'default'], { cwd: root, input: JSON.stringify({ input: { n: 1 }, context: {} }), encoding: 'utf8' });
  const answer = JSON.parse(run.stdout.trim().split('\n').at(-1) ?? 'null');
  assert.deepEqual(answer, { ok: true, server: ['function', 'function'], film: true, input: { n: 1 } }, run.stderr);
});

test('a plugin\'s code in the plugin host, and the Node it starts, import OpenFilm\'s public names, though its folder has none', { skip: process.platform === 'win32' }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-plugin-host-names-')));
  const host = startPluginHost({ bin: join(root, 'bin'), studio: 'http://127.0.0.1:9', mayRun: () => true });
  t.after(async () => { await host.close(); rmSync(root, { recursive: true, force: true }); });
  const folder = join(root, 'names');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'server.mjs'), `import { execFileSync } from 'node:child_process';
import { HttpError, writeAtomic, library } from 'openfilm/plugin-server';
import * as film from '@openfilm/film';
export default () => ({ 'GET /names': () => ({
  server: [typeof HttpError, typeof writeAtomic, typeof library], film: Object.keys(film).length > 0,
  /* a heavy job in a Node of its own: the \`node\` on its PATH has the names too */
  child: execFileSync('node', ['--input-type=module', '-e', "const f = await import('@openfilm/film'); console.log(Object.keys(f).length > 0)"], { encoding: 'utf8' }).trim(),
}) });
`);
  const answer = await host.fetch({ uid: 'local/names', source: 'mine', folder }, null, 'r/names');
  assert.deepEqual(await answer.json(), { server: ['function', 'function', 'function'], film: true, child: 'true' });
});

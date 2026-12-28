// Only called with the new QA profile created by scripts/check-blender.mjs.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setUp } from '../../apps/desktop/src/local-programs.mjs';

export async function checkRepair({ home, app, env, local }) {
  const step = local.setup[0];
  const setup = (args) => setUp({ ...local, setup: [args] }, app, { env, log: console.log });
  const offline = step.map((arg) => arg === '--online-mode' ? '--offline-mode' : arg);
  const script = join(home, 'failure.py');
  writeFileSync(script, 'raise RuntimeError("Expected QA exception")\n');
  assert.equal((await setup([...step.slice(0, -1), script])).ok, false, 'Python exceptions must fail setup');

  // Only touch the throwaway profile after verifying Blender is using it.
  const extensions = join(home, 'BLENDER_USER_EXTENSIONS');
  for (const key of ['BLENDER_USER_EXTENSIONS', 'BLENDER_USER_CONFIG']) {
    assert.equal(realpathSync(env[key]), join(home, key));
  }
  async function state(change = '') {
    const code = [
      'import os, bpy, addon_utils, json, pathlib',
      'for key in ("CONFIG", "EXTENSIONS"):',
      '    assert pathlib.Path(bpy.utils.user_resource(key)).resolve() == pathlib.Path(os.environ["BLENDER_USER_" + key]).resolve()',
      'repos = bpy.context.preferences.extensions.repos',
      'name = "bl_ext.blender_lab.mcp"',
      'assert sum(r.remote_url.rstrip("/") == "https://lab.blender.org" for r in repos) == 1',
      'assert repos[0].module != "blender_lab"',
      change,
      'print("OFSTATE" + json.dumps([*addon_utils.check(name), repos[0].enabled]))',
    ].join('\n');
    const { stdout } = await promisify(execFile)(app,
      ['--background', '--online-mode', '--python-exit-code', '1', '--python-expr', code],
      { env, cwd: home, windowsHide: true, timeout: 30_000 });
    return JSON.parse(stdout.match(/OFSTATE(\[[^\n\r]+\])/)[1]);
  }
  assert.deepEqual(await state(), [true, true, true]);
  assert.equal((await setup(offline)).ok, true);
  await state('bpy.ops.preferences.addon_disable(module=name)\nbpy.ops.wm.save_userpref()');
  assert.deepEqual(await state(), [false, false, true]);
  assert.equal((await setup(offline)).ok, true);
  assert.deepEqual(await state(), [true, true, true]);
  await state('repos[0].enabled = False\nbpy.ops.wm.save_userpref()');
  const installed = join(extensions, 'blender_lab', 'mcp');
  assert.equal(realpathSync(installed), installed);
  renameSync(installed, join(home, 'missing-addon'));
  assert.equal((await state())[1], false);
  const repair = await setup(step);
  assert.ok(repair.ok, repair.error);
  assert.deepEqual(await state(), [true, true, false]);
  console.log('PASS: setup failure, offline re-enable and missing extension repair');
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Pause the real trash chain after page-text's last check, before moveToTrash can rename the file.
const trashUrl = new URL('./trash.mjs', import.meta.url).href;
const gate = { entered: Promise.withResolvers(), release: Promise.withResolvers() };
globalThis.openfilmDeleteRaceGate = gate;
const hook = registerHooks({
  load(url, context, next) {
    if (url !== trashUrl) return next(url, context);
    return { format: 'module', shortCircuit: true, source: `
      import { moveToTrash as move, trashEach } from './trash.mjs?delete-race-original';
      export { trashEach };
      export async function moveToTrash(path, beforeMove) {
        const gate = globalThis.openfilmDeleteRaceGate;
        gate.entered.resolve();
        await gate.release.promise;
        return move(path, beforeMove);
      }
    ` };
  },
});
const { revOf, writePage } = await import('./page-text.mjs');
hook.deregister();

test('color conflict: a write after the last pre-trash check is not moved and reported as deleted', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-color-delete-race-'));
  const file = join(root, 'shot.ctf'), trash = join(root, 'trash');
  const previous = process.env.OPENFILM_TRASH_DIR;
  process.env.OPENFILM_TRASH_DIR = trash;
  t.after(() => {
    gate.release.resolve();
    delete globalThis.openfilmDeleteRaceGate;
    if (previous === undefined) delete process.env.OPENFILM_TRASH_DIR;
    else process.env.OPENFILM_TRASH_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  writeFileSync(file, '0.3');
  const pending = writePage(root, 'shot.ctf', null, revOf('0.3'), { undo: true }).then(
    value => ({ value }), error => ({ error }),
  );
  await gate.entered.promise;
  writeFileSync(file, '-1');
  gate.release.resolve();
  const outcome = await pending;
  const trashed = existsSync(trash) ? readdirSync(trash).map(name => ({ name, text: readFileSync(join(trash, name), 'utf8') })) : [];
  const original = existsSync(file) ? readFileSync(file, 'utf8') : null;
  t.diagnostic(JSON.stringify({ case: 'delete-after-last-check', status: outcome.error?.status ?? 200, original, trashed }));
  assert.equal(outcome.error?.status, 409);
  assert.equal(original, '-1');
  assert.deepEqual(trashed, []);
});

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { exists, openSession, sessionRequest } from './project-studio.mjs';

const token = () => randomBytes(16).toString('hex');
async function channel(t) {
  const id = token(), dir = join(tmpdir(), 'openfilm-studio-' + id);
  await mkdir(dir);
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const project = join(dir, 'Sample Project');
  await writeFile(join(dir, 'ready.json'), JSON.stringify({ project, session: id, pid: process.pid }));
  const pending = join(dir, 'request.json'), working = join(dir, 'working.json');
  const send = (signal, fields = {}) =>
    sessionRequest(id, { project, action: 'inspect_shot', job_id: token(), ...fields }, signal);
  async function receive() {
    for (let i = 0; i < 250 && !await exists(pending); i++) await delay(20);
    const request = JSON.parse(await readFile(pending, 'utf8'));
    assert(request.deadline > Date.now() / 1000);
    return request;
  }
  return { project, pending, working, dir, receive, send };
}

test('cancelling an unclaimed operation retracts only that job and the same session can recover', async t => {
  const { pending, dir, send, receive } = await channel(t);
  const controller = new AbortController();
  const first = send(controller.signal);
  const request = await receive();
  await assert.rejects(send(controller.signal), { code: 'EEXIST' });
  assert.deepEqual(await receive(), request);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), ['ready.json']);

  const second = send(new AbortController().signal);
  const next = await receive();
  assert.notEqual(next.job_id, request.job_id);
  await rm(pending);
  const reply = { ...next, pid: process.pid };
  await writeFile(join(dir, 'reply.tmp'), JSON.stringify(reply));
  await rename(join(dir, 'reply.tmp'), join(dir, next.job_id + '.json'));
  assert.deepEqual(await second, reply);
  assert.deepEqual(await readdir(dir), ['ready.json']);
});

test('an interrupted render leaves frames for the running editor and does not allow overlapping work', async t => {
  const { pending, working, dir, send, receive } = await channel(t);
  const controller = new AbortController();
  const render = send(controller.signal, { action: 'render_shot', output_dir: join(dir, 'frames') });
  const request = await receive();
  await rename(pending, working);
  controller.abort();
  await assert.rejects(render, err => err.keepFrames && err.message.includes('frames'));
  await assert.rejects(send(new AbortController().signal), /busy/);
  assert.deepEqual(JSON.parse(await readFile(working, 'utf8')), request);
});

test('opening a cancelled session does not start the executable', async () => {
  await assert.rejects(openSession({ signal: AbortSignal.abort() }), { name: 'AbortError' });
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { exists, openSession, publish, sessionRequest, startApart } from './project-studio.mjs';

const token = () => randomBytes(16).toString('hex');
async function channel(t) {
  const id = token(), dir = join(tmpdir(), 'openfilm-studio-' + id);
  await mkdir(dir);
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const project = join(dir, 'Sample Project');
  await writeFile(join(dir, 'ready.json'), JSON.stringify({ project, session: id, pid: process.pid }));
  const pending = join(dir, 'request.json'), working = join(dir, 'working.json');
  const send = (signal, fields = {}, options) =>
    sessionRequest(id, { project, action: 'inspect_shot', job_id: token(), ...fields }, signal, options);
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

test('a finished film is put at its name whole, and never over a file already there', async t => {
  const { dir } = await channel(t);
  const made = join(dir, 'encoded.mp4'), file = join(dir, 'take.mp4');
  await writeFile(made, 'film');
  await publish(made, file);
  assert.equal(await readFile(file, 'utf8'), 'film');
  await rm(made);
  await writeFile(made, 'another');
  await assert.rejects(publish(made, file), { code: 'EEXIST' });
  assert.equal(await readFile(file, 'utf8'), 'film');
});

test('an editor that ends a render when asked leaves no frames and takes the next request', async t => {
  const { pending, working, dir, send, receive } = await channel(t);
  const controller = new AbortController();
  const render = send(controller.signal, { action: 'render_shot', output_dir: join(dir, 'frames') }, { stops: true });
  const request = await receive();
  await rename(pending, working);
  controller.abort();
  const refused = assert.rejects(render, err => err.name === 'AbortError' && !err.keepFrames);
  const mark = join(dir, request.job_id + '.cancel');
  for (let i = 0; i < 250 && !await exists(mark); i++) await delay(20);
  await writeFile(join(dir, request.job_id + '.json'), JSON.stringify({ pid: process.pid, error: 'Render cancelled.' }));
  await rm(working);
  await refused;
  assert.deepEqual(await readdir(dir), ['ready.json']);
});

const stays = 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid, parent: process.ppid, ' +
  'cwd: process.cwd(), value: process.env.OF_VALUE, node: process.env.ELECTRON_RUN_AS_NODE ?? null })); setTimeout(() => {}, 20000)';

async function told(file) {
  for (let i = 0; i < 500; i++) {
    const text = await readFile(file, 'utf8').catch(() => '');
    if (text.endsWith('}')) return JSON.parse(text);
    await delay(20);
  }
  throw new Error('The editor said nothing.');
}

test('an editor is started apart: with its own arguments, folder and variables, and not as a child of the connector', async t => {
  const { dir } = await channel(t);
  const file = join(dir, 'said 说明.json');
  const pid = await startApart(process.execPath, ['-e', stays, file], { cwd: dir, env: { OF_VALUE: 'a "b" c' } });
  t.after(() => { try { process.kill(pid); } catch { /* ended */ } });
  const said = await told(file);
  assert.equal(said.pid, pid);
  assert.notEqual(said.parent, process.pid);
  assert.deepEqual([said.value, said.node], ['a "b" c', null]);
  await assert.rejects(startApart(join(dir, 'missing.exe'), []), /Could not start missing\.exe/);
});

test('ending the connector and all it started leaves the editor open', { skip: process.platform !== 'win32' && 'Windows only' }, async t => {
  const { dir } = await channel(t);
  const file = join(dir, 'said.json');
  const connector = spawn(process.execPath, ['--input-type=module', '-e',
    `import { startApart } from ${JSON.stringify(new URL('./project-studio.mjs', import.meta.url).href)};
     await startApart(process.execPath, ['-e', ${JSON.stringify(stays)}, ${JSON.stringify(file)}]); setTimeout(() => {}, 20000);`]);
  const { pid } = await told(file);
  t.after(() => { try { process.kill(pid); } catch { /* ended */ } });
  await delay(300);
  await new Promise(resolve => spawn('taskkill', ['/pid', String(connector.pid), '/T', '/F']).on('exit', resolve));
  assert.doesNotThrow(() => process.kill(pid, 0));
});

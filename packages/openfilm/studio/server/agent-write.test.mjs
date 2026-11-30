// Words written by the person's own agent (agent-write.mjs): a canvas's text node, a prompt in the library's
// generation pane.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { agentWriteRoute } from './agent-write.mjs';

test("words are written by the person's agent, from what they ask and what is given with it", async () => {
  const post = (body) => Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST' });
  const answer = () => { const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } }; return res; };
  let asked = '';
  const res = answer();
  const model = { agent: 'codex', options: { model: 'model-b', effort: 'low' } };
  assert.equal(await agentWriteRoute(/** @type {any} */ (post({ prompt: 'a three-shot script', inputs: ['a fox at dawn', 3], model })), /** @type {any} */ (res), 'agent-write',
    async (text, _signal, selected) => { asked = text; assert.deepEqual(selected, model); return '  1. The fox wakes.\n'; }), true);
  assert.deepEqual([res.status, JSON.parse(res.body)], [200, { text: '1. The fox wakes.' }]);
  assert.match(asked, /\[1\] a fox at dawn/);
  assert.match(asked, /a three-shot script$/);
  assert.doesNotMatch(asked, /\[2\]/);
  /* no agent here (a browser's Studio): refused, saying so */
  await assert.rejects(agentWriteRoute(/** @type {any} */ (post({ prompt: 'x' })), /** @type {any} */ (answer()), 'agent-write', undefined),
    (e) => e.status === 409 && e.extra?.code === 'no-agent');
  await assert.rejects(agentWriteRoute(/** @type {any} */ (post({})), /** @type {any} */ (answer()), 'agent-write', async () => ''), (e) => e.status === 400);
  assert.equal(await agentWriteRoute(/** @type {any} */ ({ method: 'GET' }), /** @type {any} */ (answer()), 'agent-write', undefined), false);
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test("a picture given with the words is looked at: a JPEG as the cover's frame is written (ffmpeg 8 gave none, sought)", { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-agent-write-'));
  try {
    await mkdir(join(root, 'covers', 'landscape'), { recursive: true });
    const made = (/** @type {string[]} */ out) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720', '-frames:v', '1', ...out]);
    made(['-q:v', '2', '-f', 'mjpeg', join(root, 'covers', 'landscape', 'frame-13299.jpg')]);
    made(['-update', '1', join(root, 'look.png')]);
    const post = (body) => Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST' });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    let asked = '', seen = [];
    await agentWriteRoute(/** @type {any} */ (post({ prompt: 'a title', attachments: ['covers/landscape/frame-13299.jpg', 'look.png'] })), /** @type {any} */ (res), 'agent-write',
      async (text, _signal, _model, images) => { asked = text; seen = images; return 'ok'; }, root);
    assert.equal(res.status, 200);
    assert.deepEqual(seen.map((i) => i.mimeType), ['image/jpeg', 'image/jpeg']);
    for (const i of seen) assert.deepEqual([...Buffer.from(i.data, 'base64').subarray(0, 2)], [0xff, 0xd8], 'a JPEG, not nothing');
    assert.match(asked, /Image attachment "frame-13299\.jpg": image 1\./);
    assert.match(asked, /Image attachment "look\.png": image 2\./);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

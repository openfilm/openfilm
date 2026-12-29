import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { localVoice } from './local-voice.mjs';

/* a model made up: it says how many samples it was given, after a line of a library's own; `die` stops it */
const MODEL = `
  const lines = require('node:readline').createInterface({ input: process.stdin });
  console.log('loading weights'); console.log(JSON.stringify({ ready: true }));
  lines.on('line', (line) => {
    const said = Buffer.from(line, 'base64');
    if (said.toString() === 'die') process.exit(1);
    console.log(JSON.stringify(said.toString() === 'bad!' ? { error: 'no' } : { text: process.argv[1] + ':' + said.length }));
  });
  lines.on('close', () => process.exit(0));`;
const begun = [];
const start = (model) => { const child = spawn(process.execPath, ['-e', MODEL, model], { stdio: ['pipe', 'pipe', 'ignore'] }); begun.push(child); return child; };
const ended = (child) => (child.exitCode !== null || child.signalCode ? Promise.resolve() : new Promise((done) => child.once('exit', done)));

test('one process hears one sentence after another, in order; another model takes its place', async (t) => {
  begun.length = 0;
  const voice = localVoice({ start });
  t.after(voice.close);
  voice.warm('small');
  voice.warm('small');
  assert.equal(begun.length, 1, 'loaded once');
  assert.deepEqual(await Promise.all([voice.hear('small', Buffer.alloc(2)), voice.hear('small', Buffer.alloc(6))]), ['small:2', 'small:6']);
  await assert.rejects(voice.hear('small', Buffer.from('bad!')), /no/);
  assert.equal(await voice.hear('small', Buffer.alloc(8)), 'small:8', 'and hears on');
  assert.equal(await voice.hear('turbo', Buffer.alloc(4)), 'turbo:4');
  assert.equal(begun.length, 2);
  await ended(begun[0]);
});

test('a model that stops is said, and begun again the next time; one not spoken to is let go', async (t) => {
  begun.length = 0;
  const voice = localVoice({ start, idleMs: 400 });
  t.after(voice.close);
  await assert.rejects(voice.hear('small', Buffer.from('die')), /stopped/);
  assert.equal(await voice.hear('small', Buffer.alloc(2)), 'small:2');
  assert.equal(begun.length, 2);
  await wait(100);
  assert.equal(begun[1].exitCode, null, 'kept for the next sentence');
  await ended(begun[1]);
  assert.equal(await voice.hear('small', Buffer.alloc(4)), 'small:4');
  assert.equal(begun.length, 3);
});

test('a program that cannot be begun is said too', async () => {
  const voice = localVoice({ start: () => spawn('/nowhere/at-all', [], { stdio: ['pipe', 'pipe', 'ignore'] }) });
  await assert.rejects(voice.hear('small', Buffer.alloc(2)), /stopped/);
});

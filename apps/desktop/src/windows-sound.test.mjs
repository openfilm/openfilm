import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { STEP, keepSoundUp, leftDown, openHelper, sessionsIn } from './windows-sound.mjs';

test('only whole steps of 18 dB are taken for a level left behind', () => {
  assert.equal(STEP, 0.12589253485202790);
  assert.equal(leftDown([0.125892535, 0.125892535]), 18);
  /* the numbers of the public reports: two, three and four steps, each written by a program in 32 bits */
  assert.equal(leftDown([0.015848930925130844, 0.015848930925130844]), 36);
  assert.equal(leftDown([0.0019952619913965464, 0.0019952619913965464]), 54);
  assert.equal(leftDown([0.00025118858, 0.00025118858]), 72);
  /* some of eight channels put back by hand, the rest not */
  assert.equal(leftDown([1, 1, 0.015848932, 0.015848932, 0.015848932, 0.015848932, 0.015848932, 0.015848932]), 36);
  /* at full, turned down by somebody, a balance, silent, on its way down, a balance and a step: not ours to touch */
  for (const levels of [[1, 1], [0.5, 0.5], [1, 0.3], [0, 0], [0.12, 0.12], [0.2, 0.2], [0.7943282, 0.099999994], [0.125892535, 0.5], [], [NaN]]) {
    assert.equal(leftDown(levels), 0, JSON.stringify(levels));
  }
});

test('the helper\'s answer is read, whatever way a number is written', () => {
  assert.deepEqual(sessionsIn('ok|0 1 0 0.125892535 0.125892535|1 0.53 1 1.584893E-02'), [
    { index: 0, volume: 1, muted: false, levels: [0.125892535, 0.125892535] },
    { index: 1, volume: 0.53, muted: true, levels: [0.01584893] },
  ]);
  assert.deepEqual(sessionsIn('ok'), []);
  assert.equal(sessionsIn('error COMException 88890004'), null);
  assert.equal(sessionsIn(null), null);
});

/** Windows made up: the levels it keeps, what it was asked, and how it answers a `set`. */
function madeUp(sounds, { set = () => 'ok' } = {}) {
  const at = { sounds, asked: [], opened: 0, closed: 0, log: [] };
  const open = () => {
    at.opened++;
    return {
      async ask(line) {
        at.asked.push(line);
        const [word, index, level] = line.split(' ');
        if (word === 'read') return ['ok', ...at.sounds.map((levels, i) => `${i} 1 0 ${levels.join(' ')}`)].join('|');
        const said = set();
        if (said === 'ok') at.sounds[index] = at.sounds[index].map(() => Number(level));
        return said;
      },
      close() { at.closed++; },
    };
  };
  const keeper = keepSoundUp({ processes: () => [11, 22], open, log: (line) => at.log.push(line), first: 5, every: 20, rest: 60, retry: 200, rise: 0 });
  return { at, keeper };
}

test('what another program left down comes up at the first sound, and again when it is left down later', async (t) => {
  const { at, keeper } = madeUp([[0.125892535, 0.125892535], [0.5, 0.5]]);
  t.after(() => keeper.stop());
  assert.equal(keeper.describe(), null);
  await wait(40);
  assert.equal(at.opened, 0, 'nothing is started before a sound');
  keeper.heard('film', true);
  await wait(60);
  assert.deepEqual(at.sounds, [[1, 1], [0.5, 0.5]]);
  assert.deepEqual(at.asked.slice(0, 2), ['read 11 22', 'set 0 1 0']);
  assert.equal(at.log.length, 1);
  assert.match(at.log[0], /-18 dB/);
  assert.match(keeper.describe(), /^100%, channels 0\.0 dB \/ 0\.0 dB; 100%, channels -6\.0 dB \/ -6\.0 dB \(put back .+ from -18 dB\)$/);
  at.sounds[0] = [0.015848932, 0.015848932];
  await wait(60);
  assert.deepEqual(at.sounds[0], [1, 1]);
  assert.equal(at.opened, 1);
});

test('while the other program is at work its level stands, and comes up once it is not', async (t) => {
  let working = true;
  const { at, keeper } = madeUp([[0.125892535, 0.125892535]], { set: () => (working ? 'busy' : 'ok') });
  t.after(() => keeper.stop());
  keeper.heard('film', true);
  await wait(60);
  assert.deepEqual(at.sounds[0], [0.125892535, 0.125892535]);
  assert.deepEqual(at.log, []);
  working = false;
  await wait(60);
  assert.deepEqual(at.sounds[0], [1, 1]);
});

test('no more is asked once nothing is heard, and the helper goes a while later', async (t) => {
  const { at, keeper } = madeUp([[1, 1]]);
  t.after(() => keeper.stop());
  keeper.heard('film', true);
  keeper.heard('song', true);
  await wait(30);
  keeper.heard('film', false);
  await wait(40);
  assert.equal(at.closed, 0, 'the song is still heard');
  keeper.heard('song', false);
  await wait(25);
  const asked = at.asked.length;
  await wait(100);
  assert.equal(at.asked.length, asked);
  assert.equal(at.closed, 1);
  /* a sound that is over at once is looked at too */
  at.sounds[0] = [0.125892535, 0.125892535];
  keeper.heard('click', true);
  keeper.heard('click', false);
  await wait(40);
  assert.deepEqual(at.sounds[0], [1, 1]);
  assert.equal(at.opened, 2);
});

test('a computer that cannot be asked is let be for a while, an error is asked again and said once', async (t) => {
  const gone = { opened: 0, closed: 0, log: [] };
  const deaf = keepSoundUp({
    processes: () => [1], first: 5, every: 10, retry: 1000, log: (line) => gone.log.push(line),
    open: () => { gone.opened++; return { ask: async () => null, close() { gone.closed++; } }; },
  });
  t.after(() => deaf.stop());
  deaf.heard('film', true);
  await wait(80);
  assert.deepEqual([gone.opened, gone.closed, gone.log.length], [1, 1, 1]);

  let first = true;
  const moved = madeUp([[0.125892535, 0.125892535]], { set: () => { const said = first ? 'error COMException 88890004' : 'ok'; first = false; return said; } });
  t.after(() => moved.keeper.stop());
  moved.keeper.heard('film', true);
  await wait(80);
  assert.deepEqual(moved.at.sounds[0], [1, 1]);
  assert.equal(moved.at.opened, 1);
});

/* The real Windows: its compiler takes the source and its Core Audio answers. With an output device there, a sound of
   another process is turned down as the reports have it and comes up again. */
const onWindows = { skip: process.platform !== 'win32' && 'needs Windows' };

test('Windows compiles the helper and answers', onWindows, async (t) => {
  const helper = openHelper();
  t.after(() => helper.close());
  const answer = await helper.ask(`read ${process.pid}`);
  /* a computer without Windows' audio service says so instead */
  assert.match(String(answer), /^ok$|^error COMException /);
  assert.equal(await helper.ask('nonsense'), 'error unknown');
});

test('Windows: a sound left at -18 dB is put back, one somebody turned down is not', onWindows, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sound-'));
  const wav = join(dir, 'tone.wav');
  writeFileSync(wav, tone());
  const player = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '$p = New-Object Media.SoundPlayer $env:OPENFILM_TEST_TONE; $p.PlayLooping(); Start-Sleep 60'],
  { windowsHide: true, stdio: 'ignore', env: { ...process.env, OPENFILM_TEST_TONE: wav } });
  const helper = openHelper();
  t.after(async () => {
    helper.close();
    if (player.exitCode === null) { player.kill(); await new Promise((done) => player.once('exit', done)); }
    rmSync(dir, { recursive: true, force: true });
  });
  const levels = async () => sessionsIn(await helper.ask(`read ${player.pid}`))?.[0]?.levels;
  let now;
  for (let i = 0; i < 40 && !now?.length; i++) { now = await levels(); if (!now?.length) await wait(500); }
  if (!now?.length) return t.skip('no sound could be played: no output device here');
  const before = now;
  try {
    assert.equal(await helper.ask('set 0 0.5 0'), 'ok');
    const keeper = keepSoundUp({ processes: () => [player.pid], first: 10, every: 500 });
    try {
      keeper.heard('tone', true);
      /* its PowerShell and the compiler take seconds on a busy computer */
      for (let i = 0; i < 80 && !keeper.describe(); i++) await wait(500);
      assert.match(String(keeper.describe()), /-6\.0 dB/);
      await wait(1500);
      assert.deepEqual((await levels()).map((l) => Math.round(l * 1000)), before.map(() => 500));
      assert.equal(await helper.ask(`set 0 ${STEP} 0`), 'ok');
      assert.equal(leftDown(await levels()), 18);
      for (let i = 0; i < 40 && !/put back/.test(String(keeper.describe())); i++) await wait(250);
      assert.deepEqual(await levels(), before.map(() => 1));
      assert.match(keeper.describe(), /from -18 dB/);
    } finally { keeper.stop(); }
  } finally {
    /* Windows keeps the level for PowerShell's path: left as it was found */
    if (before.every((l) => l === before[0])) { await levels(); await helper.ask(`set 0 ${before[0]} 0`); }
  }
});

/** A second of a very quiet 440 Hz, 48 kHz stereo. */
function tone() {
  const frames = 48000;
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + frames * 4, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(48000, 24);
  wav.writeUInt32LE(48000 * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(200 * Math.sin((2 * Math.PI * 440 * i) / 48000));
    wav.writeInt16LE(v, 44 + i * 4); wav.writeInt16LE(v, 46 + i * 4);
  }
  return wav;
}

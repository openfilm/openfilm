import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createExports } from './exports.mjs';
import { filmHtml } from '../lib/film-doc.mjs';

/* A clip whose sound is changed (film.html's `audio`) goes into an editing project as a file of its own, with the sound
   the film has: another editor has nothing for a voice, a room or a pitch that goes with the speed. Its volume and its
   fades are not in that file: they stay to be changed there. */

const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = { skip: !haveFfmpeg && 'no ffmpeg', timeout: 240_000 };
const RATE = 48_000;
let scratch;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-export-clip-sound-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
});
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A file with a tone of its own on each side. */
const tones = (file, left, right, seconds, more = []) => execFileSync('ffmpeg', ['-v', 'error', ...more, '-f', 'lavfi', '-i',
  `aevalsrc='0.2*sin(2*PI*${left}*t)|0.2*sin(2*PI*${right}*t)':s=${RATE}:d=${seconds}`, ...(more.length ? ['-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k'] : []), file]);

/** A sound's length, and how loud a tone is on each of its sides between two seconds (its amplitude). */
function heard(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'], { maxBuffer: 1 << 27 });
  const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  return {
    seconds: all.length / 2 / RATE,
    tone: (hz, from = 0.2, to = 0.8) => [0, 1].map((side) => {
      let re = 0, im = 0, sum = 0;
      const a = Math.round(from * RATE), b = Math.round(to * RATE);
      for (let i = a; i < b; i++) {
        const w = 1 - Math.cos((2 * Math.PI * (i - a)) / (b - a)), p = (2 * Math.PI * hz * i) / RATE, v = w * all[2 * i + side];
        re += v * Math.cos(p); im += v * Math.sin(p); sum += w;
      }
      return Math.round(((2 * Math.hypot(re, im)) / sum) * 1000) / 1000;
    }),
  };
}

test('a clip whose sound is changed is a file of its own in an editing project, as the film has it, its volume and fades left to the editor', ffmpeg, async () => {
  const root = join(scratch, 'Changed');
  mkdirSync(join(root, 'assets'), { recursive: true });
  mkdirSync(join(root, 'parts', 'in'), { recursive: true });
  tones(join(root, 'assets/rec.mp4'), 440, 880, 3, ['-f', 'lavfi', '-i', 'color=size=160x90:rate=25:duration=3']);
  tones(join(root, 'assets/talk.wav'), 500, 1500, 4);
  tones(join(root, 'assets/plain.wav'), 600, 700, 3);
  const stage = { w: 160, h: 90 };
  writeFileSync(join(root, 'parts/in/film.html'), filmHtml({ stage, tracks: [
    { clips: [{ id: 'inner', src: '../../assets/talk.wav', time: [0, 2], overrides: [{ audio: { channels: 'left' } }] }] }] }));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage, tracks: [
    { clips: [{ id: 'rec', src: 'assets/rec.mp4', time: [0, 2], overrides: [{ fade: [0, 0.5], audio: { channels: 'swap' } }] }] },
    { clips: [{ id: 'talk', src: 'assets/talk.wav', at: 0.4, time: [1, 3], speed: 2, volume: 0.5, overrides: [{ audio: { preservesPitch: false, balance: -1 } }] }] },
    { clips: [{ id: 'plain', src: 'assets/plain.wav', time: [0, 2] }] },
    { clips: [{ id: 'part', src: 'parts/in/film.html', time: [0, 2] }] },
    { clips: [{ id: 'bent', src: 'assets/talk.wav', time: [0, 2], speed: 2, speedCurve: [[0, 2], [2, 2]], overrides: [{ audio: { preservesPitch: false, balance: -1 } }] }] },
  ] }));
  const exports = createExports({ drafts: () => null });
  const job = exports.start({ id: 'p', name: 'Changed', path: root }, { kind: 'nle', fps: 25, audio: 'clips' });
  let done;
  for (;;) {
    done = exports.list('p').find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(done.status)) break;
    await new Promise((r) => { setTimeout(r, 50); });
  }
  assert.equal(done.status, 'done', done.error);
  const media = join(dirname(done.out), 'media'), files = readdirSync(media).sort();
  const of = (name) => { const file = files.find((f) => f.includes(name)); assert.ok(file, `${name} in ${files}`); return heard(join(media, file)); };

  const rec = of('rec sound');
  assert.ok(Math.abs(rec.seconds - 2) < 0.001, `as long as its clip: ${rec.seconds}`);
  assert.deepEqual([rec.tone(440), rec.tone(880)], [[0, 0.2], [0.2, 0]], 'its sides changed over');
  assert.deepEqual(rec.tone(880, 1.8, 1.98), [0.2, 0], 'its fade is the editor\'s to make');
  const talk = of('talk sound');
  assert.ok(Math.abs(talk.seconds - 1) < 0.001, `at its speed: ${talk.seconds}`);
  assert.deepEqual([talk.tone(1000), talk.tone(500)], [[0.2, 0], [0, 0]], 'its pitch gone with it, on the left alone, as loud as it is in its file');
  const bent = of('bent sound');
  assert.ok(Math.abs(bent.seconds - 1) < 0.001, `as long as its curve makes it: ${bent.seconds}`);
  assert.deepEqual([bent.tone(1000), bent.tone(500)], [[0.2, 0], [0, 0]], 'along a curve too');
  assert.deepEqual(of('inner sound').tone(500), [0.2, 0.2], 'and one inside a film that is a clip of it');
  assert.ok(files.includes('plain.wav'), `one that is not changed is its own file: ${files}`);

  const xml = readFileSync(done.out, 'utf8');
  const items = [...xml.slice(xml.indexOf('<audio>')).matchAll(/<clipitem[\s\S]*?<\/clipitem>/g)].map(([one]) => one);
  const place = (id) => { const one = items.find((x) => x.includes(`<name>${id}</name>`)); assert.ok(one, `${id} in the timeline`); return [Number(/<start>(-?\d+)</.exec(one)[1]), Number(/<end>(-?\d+)</.exec(one)[1]), Number(/<in>(-?\d+)</.exec(one)[1])]; };
  assert.deepEqual([place('rec'), place('talk'), place('plain')], [[0, 50, 0], [10, 35, 0], [0, 50, 0]], 'each where the film has it');
  const talking = items.find((x) => x.includes('<name>talk</name>'));
  assert.match(talking, /<parameterid>level<\/parameterid>[\s\S]*?<value>0?\.5\d*<\/value>/, 'its volume is the editor\'s');
});

test('OTIO markers follow the original recording through pitch, channel, curve and reverse processing', ffmpeg, async () => {
  const root = join(scratch, 'Markers');
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  // A short pulse at three seconds. A video supplies the detached sound that can play in reverse.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    `aevalsrc='if(between(t,2.94,3.06),0.8*sin(2*PI*440*t),0)':s=${RATE}:d=6`, '-ac', '2', join(root, 'pulse.wav')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=60000/1001:duration=6',
    '-i', join(root, 'pulse.wav'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', join(root, 'pulse.mov')]);
  const speedCurve = [[1, 1], [2, 1], [5, 5]];
  const pitch = { audio: { preservesPitch: false } };
  const clips = [
    { id: 'pitch', overrides: [pitch] },
    { id: 'channel', overrides: [{ audio: { channels: 'left' } }] },
    { id: 'fade', overrides: [{ ...pitch, fade: [0.1, 0.1] }] },
    { id: 'curve', speedCurve, overrides: [pitch] },
    { id: 'back', src: 'pulse.mov', sound: true, reverse: true, speedCurve, overrides: [pitch] },
  ];
  const tracks = clips.map(c => ({ clips: [{ src: 'pulse.wav', speed: 2, time: [1, 5], ...c }] }));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks }));
  const markers = clips.flatMap(({ id }) => [.98, 1.5, 3, 5.02].map(t => ({ id: `${id}-${t}`, clip: id, t, color: 'blue' })));
  writeFileSync(join(root, '.openfilm', 'markers.json'), JSON.stringify(markers));
  const exports = createExports({ drafts: () => null });
  const job = exports.start({ id: 'm', name: 'Markers', path: root }, { kind: 'nle', format: 'otio', fps: 30, audio: 'clips', footage: 'render' });
  let done;
  for (;;) {
    done = exports.list('m').find(j => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(done.status)) break;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.equal(done.status, 'done', done.error);
  const doc = JSON.parse(readFileSync(done.out, 'utf8'));
  const audio = doc.tracks.children.flatMap(track => track.children);
  const expected = { pitch: [8, 30], channel: [8, 30], fade: [8, 30], curve: [15, 46], back: [45, 14] };
  for (const { id } of clips) {
    const clip = audio.find(c => c.name === id);
    assert.deepEqual(clip.markers.map(m => m.marked_range.start_time.value), expected[id], id);
    const wav = join(dirname(done.out), clip.media_references.MAIN.target_url);
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', wav, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']);
    const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    let power = 0, center = 0;
    for (let i = 0; i < samples.length; i++) {
      const energy = samples[i] ** 2;
      power += energy;
      center += i * energy;
    }
    const pulseFrame = center / power / RATE * 30;
    assert.ok(Math.abs(pulseFrame - expected[id][1]) < 1, `${id} pulse at frame ${pulseFrame}`);
  }
});

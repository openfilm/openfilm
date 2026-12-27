import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { mono, says } from '../studio/sound-made.mjs';

const rate = 48_000;
const available = ['ffmpeg', 'ffprobe'].every((cmd) => spawnSync(cmd, ['-version'], { windowsHide: true }).status === 0);
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { windowsHide: true, timeout: 15_000, maxBuffer: 1 << 26 });
const tone = (file, expr) => ffmpeg('-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=${rate}:d=2:c=mono`, '-c:a', 'pcm_f32le', file);
const left = (file) => new Float32Array(Uint8Array.from(ffmpeg('-i', file, '-af', 'pan=mono|c0=c0', '-f', 'f32le', '-')).buffer);
function rms(samples, start, end) {
  const part = samples.subarray(Math.round(start * rate), Math.round(end * rate));
  return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length);
}

test('saved voice cleanup, clip gain and ducking survive Sound being off in a film export and its stems',
  { skip: !available && 'no FFmpeg', timeout: 90_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'of-mix-export-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    process.env.OPENFILM_HOME = join(dir, 'home');
    process.env.OPENFILM_SHARED_HOME = join(dir, 'shared');
    process.env.OPENFILM_EXPORTS = join(dir, 'out');
    const { setPluginOn } = await import('openfilm/plugins');
    const { createExports } = await import('../../plugins/film/server/exports.mjs');
    setPluginOn('sound', false);
    const path = join(dir, 'Film');
    mkdirSync(path);
    // Deliberately swap the usual filename hints. Test low rumble, a clear voice, then room tone.
    tone(join(path, 'music.wav'), 'if(lt(t,0.5),0.03*sin(2*PI*25*t),if(lt(t,1.25),0.2,0.0015)*sin(2*PI*750*t))');
    tone(join(path, 'voice.wav'), '0.08*sin(2*PI*300*t)');
    writeFileSync(join(path, 'film.html'), `<!doctype html><html>
<head><meta name="viewport" content="width=320, height=180"></head><body>
<section><audio id="dialogue" src="music.wav" volume="0.5" overrides='[{"voiceClean":0.75}]' data-sound-role="voice"></audio></section>
<section><audio id="bed" src="voice.wav" overrides='[{"volume":[[0,1],[0.25,1],[0.5,0.25],[1.25,0.25],[1.6,1]]}]' data-sound-role="music"></audio></section>
</body></html>\n`);

    async function render(ask) {
      const ended = Promise.withResolvers();
      const queue = createExports({ onChange(job) {
        if (['done', 'failed', 'cancelled'].includes(job.status)) ended.resolve(job);
      } });
      try {
        queue.start({ id: 'mix', name: 'Mix', path }, ask);
        const job = await ended.promise;
        assert.equal(job.status, 'done', job.error);
        return job;
      } finally { await queue.stopAll(); }
    }
    const job = await render({ kind: 'audio', format: 'wav', mix: true, stems: true });
    assert.deepEqual(job.outputs.map((file) => basename(file)), ['Mix - mix.wav', 'Mix - voice.wav', 'Mix - music.wav']);
    const [mix, voice, music] = job.outputs.map(left);
    assert.ok([mix, voice, music].every((channel) => channel.length === 2 * rate));

    const recorded = left(join(path, 'music.wav'));
    const gain = (a, b) => rms(voice, a, b) / rms(recorded, a, b);
    assert.ok(Math.abs(gain(0.7, 1.1) - 0.5) < 0.01, 'dialogue has the requested clip gain');
    assert.ok(gain(0.2, 0.4) < 0.25, 'low-frequency rumble is reduced beyond clip gain');
    const tail = gain(1.85, 1.98);
    assert.ok(tail > 0.12 && tail < 0.29, 'the expander softens room tone without muting it');
    const before = rms(music, 0.05, 0.2);
    assert.ok(Math.abs(rms(music, 0.7, 1.1) / before - 0.25) < 0.005, 'music ducks during the words');
    assert.ok(Math.abs(rms(music, 1.7, 1.9) / before - 1) < 0.005, 'music comes back');
    assert.ok(mix.every((sample, i) => Math.abs(sample - voice[i] - music[i]) < 2 / 32768), 'the stems sum to this unclipped mix within PCM16 rounding');

    // The video renderer goes through a separate worker. Check the embedded soundtrack after AAC encoding.
    const movie = left((await render({ kind: 'video', codec: 'h264', fps: 10, hardware: false })).out);
    for (const [a, b] of [[0.15, 0.4], [0.7, 1.1], [1.7, 1.95]]) {
      const ratio = rms(movie, a, b) / rms(mix, a, b);
      assert.ok(Math.abs(ratio - 1) < 0.05, `the video's ${a}–${b}s audio matches the mix (${ratio})`);
    }
  });

test('music that gives way to speech is lower where someone speaks in every export: the sound, a video and an editing project',
  { skip: !available && 'no FFmpeg', timeout: 90_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'of-duck-export-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
    Object.assign(process.env, { OPENFILM_HOME: join(dir, 'home'), OPENFILM_SHARED_HOME: join(dir, 'shared'), OPENFILM_EXPORTS: join(dir, 'out') });
    const { createExports } = await import('../../plugins/film/server/exports.mjs');
    const path = join(dir, 'Film');
    mkdirSync(path);
    writeFileSync(join(path, 'line.wav'), mono(4, says));
    writeFileSync(join(path, 'bed.wav'), mono(8, (x) => 0.3 * Math.sin(2 * Math.PI * 277 * x)));
    /* it speaks from 1 to 3 s of its file: from 3 to 5 of the film */
    writeFileSync(join(path, 'film.html'), `<!doctype html><html>
<head><meta name="viewport" content="width=320, height=180"></head><body>
<section><audio id="line" src="line.wav" at="2"></audio></section>
<section><audio id="bed" src="bed.wav" overrides='[{"audio":{"duck":12}}]'></audio></section>
</body></html>\n`);
    const render = async (ask) => {
      const ended = Promise.withResolvers();
      const queue = createExports({ onChange(job) { if (['done', 'failed', 'cancelled'].includes(job.status)) ended.resolve(job); } });
      try {
        queue.start({ id: 'duck', name: 'Duck', path }, ask);
        const job = await ended.promise;
        assert.equal(job.status, 'done', job.error);
        return job;
      } finally { await queue.stopAll(); }
    };
    const lower = 10 ** (-12 / 20);
    const [sound, film, project] = await Promise.all([render({ kind: 'audio', format: 'wav', mix: false, stems: true }),
      render({ kind: 'video', codec: 'h264', fps: 10, hardware: false }), render({ kind: 'nle', format: 'xml', fps: 25, audio: 'clips', subtitles: false })]);
    const music = left(sound.outputs.find((file) => / - music\.wav$/.test(file)));
    assert.ok(Math.abs(rms(music, 3.4, 4.6) / rms(music, 0.5, 2) - lower) < 0.01, 'lower while it speaks');
    assert.ok(Math.abs(rms(music, 6.2, 7.8) / rms(music, 0.5, 2) - 1) < 0.01, 'back after');
    const movie = left(film.out);
    assert.ok(Math.abs(rms(movie, 6.2, 7.8) / rms(movie, 0.5, 2) - 1) < 0.05);
    const folder = project.outputs?.[0] ?? project.out;
    const xml = readFileSync(/\.xml$/.test(folder) ? folder : join(folder, readdirSync(folder).find((name) => /\.xml$/.test(name))), 'utf8');
    const levels = [...xml.matchAll(/<keyframe>\s*<when>(\d+)<\/when>\s*<value>([\d.]+)<\/value>/g)].map((m) => [Number(m[1]) / 25, Number(m[2])]);
    assert.ok(levels.some(([at, v]) => at > 2.8 && at < 5.2 && Math.abs(v - lower) < 0.01), 'level keyframes in the project: ' + JSON.stringify(levels));
  });

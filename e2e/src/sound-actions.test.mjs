import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setPluginOn } from '../../packages/openfilm/src/plugins.mjs';
import { audioRepairOf, clipAudio, clipVolumeKeys, filmHtml, readFilmFile } from '../../plugins/film/lib/film-doc.mjs';
import { mono } from '../studio/sound-made.mjs';

const bin = fileURLToPath(new URL('../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
const available = ['ffmpeg', 'ffprobe'].every(cmd => spawnSync(cmd, ['-version'], { windowsHide: true }).status === 0);
const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { windowsHide: true, timeout: 15_000 });
const samples = file => new Float32Array(Uint8Array.from(ffmpeg(['-i', file, '-f', 'f32le', '-'])).buffer);

test('openfilm sound analyzes a local take, repairs one clip and can restore its original audio',
  { skip: !available && 'no FFmpeg', timeout: 90_000 }, async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-sound-actions-')));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^OPENFILM_/i.test(key)));
    delete env.npm_command;
    Object.assign(env, {
      OPENFILM_HOME: join(dir, 'home'), OPENFILM_SHARED_HOME: join(dir, 'shared'),
      OPENFILM_LIBRARY: join(dir, 'library'), OPENFILM_EXPORTS: join(dir, 'exports'),
      OPENFILM_SKILLS: join(dir, 'Skills'), OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_STATS: '1',
      OPENFILM_EXAMPLES_INDEX: join(dir, 'examples.json'),
    });
    writeFileSync(env.OPENFILM_EXAMPLES_INDEX, '{"examples":[]}');
    const cwd = join(env.OPENFILM_LIBRARY, 'Sound test');
    mkdirSync(join(cwd, '.openfilm'), { recursive: true });
    writeFileSync(join(cwd, '.openfilm', 'opened'), '');
    mkdirSync(join(cwd, 'assets'));
    const film = join(cwd, 'film.html'), src = 'assets/a.wav', source = join(cwd, src);
    ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*650*t)+0.08*sin(2*PI*36*t):s=48000:d=2', '-c:a', 'pcm_f32le', source]);
    const original = readFileSync(source);
    writeFileSync(join(env.OPENFILM_LIBRARY, 'outside.wav'), original);
    writeFileSync(film, [
      '<!doctype html><html><head><meta name="viewport" content="width=320, height=180"></head><body>',
      '<section><audio id="line" src="assets/a.wav#t=0.25,1.75" volume="0.6" at="0.25" data-sound-role="voice" ' +
        'overrides=\'[{"fade":[0.1,0.2],"volume":[[0.25,1],[0.7,0.75,"ease-in-out"],[1.6,1]]}]\'></audio></section>',
      '<section locked><audio id="locked" src="assets/a.wav" volume="0.3"></audio></section>',
      '<section><audio id="other" src="assets/a.wav"></audio></section>',
      '</body></html>', '',
    ].join('\n'));
    const read = () => {
      const { doc, problems } = readFilmFile(readFileSync(film, 'utf8'));
      assert.deepEqual(problems, []);
      return doc;
    };
    const files = () => readdirSync(cwd, { recursive: true }).filter(path => /\.(wav|part)$/i.test(path)).sort();
    const run = (ok, ...args) => {
      const result = spawnSync(process.execPath, [bin, 'sound', ...args], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 20_000 });
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.status === 0, ok, [args.join(' '), result.stdout, result.stderr].join('\n'));
      assert.ok(original.equals(readFileSync(source)), 'the original recording stays byte-for-byte intact');
      return result.stdout;
    };
    const reject = (...args) => {
      const text = readFileSync(film, 'utf8'), previous = files();
      run(false, ...args);
      assert.equal(readFileSync(film, 'utf8'), text);
      assert.deepEqual(files(), previous);
    };

    const before = read(), text = readFileSync(film, 'utf8'), initialFiles = files();
    const analysis = run(true, 'analyze', src, '--from', '0', '--to', '2', '--stream', '1');
    assert.match(analysis, /assets[\\/]a\.wav/);
    assert.match(analysis, /dBFS/i);
    const expected = 10 * Math.log10((0.2 ** 2 + 0.08 ** 2) / 2);
    assert.ok(analysis.match(/-\d+(?:\.\d+)?/g)?.some(n => Math.abs(Number(n) - expected) < 0.55), analysis);
    assert.match(run(true, 'analyze', src), /dBFS/i);
    assert.equal(readFileSync(film, 'utf8'), text);
    assert.deepEqual(files(), initialFiles);
    reject('analyze', '../outside.wav');
    reject('analyze', src, '--from', '1', '--to', '0.5');
    reject('analyze', src, '--stream', '0');
    reject('repair', 'line', '--wind', '101');
    reject('repair', 'line', '--denoise', 'no');
    reject('repair', 'missing');
    reject('repair', 'locked');

    const settings = { denoise: 50, wind: 30, room: 20, declip: 20 };
    run(true, 'repair', 'line', '--denoise', '50', '--wind', '30', '--room', '20', '--declip', '20');
    const after = read(), line = after.tracks[0].clips[0], repair = audioRepairOf(line);
    assert.ok(repair);
    assert.match(repair.src, /^assets\/repairs\/[^/]+\.wav$/);
    assert.deepEqual(repair, { src: repair.src, source: src, stream: 1, settings });
    delete line.overrides[0].audioRepair;
    assert.deepEqual(after, before, 'the trim, fades, level, keyframes and other clips sharing this take survive');
    const wav = join(cwd, repair.src), rendered = samples(wav), raw = samples(source);
    assert.equal(rendered.length, raw.length, 'the repair covers the entire source, even for a trimmed clip');
    assert.ok(rendered.every(Number.isFinite));
    assert.ok(rendered.some((v, i) => Math.abs(v - raw[i]) > 0.01), 'repair changes the samples');
    const repairedText = readFileSync(film, 'utf8');
    writeFileSync(film, repairedText.replace('<section>', '<section locked>'));
    reject('restore', 'line');
    writeFileSync(film, repairedText);
    setPluginOn('sound', false, env.OPENFILM_SHARED_HOME);
    reject('analyze', src);
    reject('repair', 'other', '--wind', '50');
    reject('restore', 'line');
    setPluginOn('sound', true, env.OPENFILM_SHARED_HOME);
    run(true, 'restore', 'line');
    assert.deepEqual(read(), before);

    // Reopen an earlier edit whose rendered WAV has since disappeared.
    writeFileSync(film, repairedText);
    renameSync(wav, join(dir, 'removed.wav'));
    run(true, 'restore', 'line');
    assert.deepEqual(read(), before);
    assert.deepEqual(files(), initialFiles);
    const restored = readFileSync(film, 'utf8');
    run(true, 'restore', 'line');
    assert.equal(readFileSync(film, 'utf8'), restored, 'restoring an original clip is a no-op');
    assert.deepEqual(files(), initialFiles);

    // Repeat on an untrimmed clip without any overrides. Reapplying the same settings starts
    // from the original take, so it cannot double-process the first render.
    const other = () => audioRepairOf(read().tracks[2].clips[0]);
    run(true, 'repair', 'other');
    const first = other();
    assert.deepEqual(first.settings, { denoise: 80, wind: 0, room: 0, declip: 50 });
    const saved = samples(join(cwd, first.src));
    run(true, 'repair', 'other', '--wind', '90');
    const adjusted = other();
    assert.equal(adjusted.source, src);
    assert.equal(adjusted.settings.wind, 90);
    assert.notEqual(adjusted.src, first.src);
    assert.deepEqual(samples(join(cwd, first.src)), saved, 'prior renders remain available for undo');
    run(true, 'repair', 'other');
    assert.deepEqual(samples(join(cwd, other().src)), saved, 'default settings reproduce the first repair');
    run(true, 'restore', 'other');
    assert.deepEqual(read(), before);
  });

test('openfilm sound mix brings the voices to one loudness and has the music give way, once and by itself',
  { skip: !available && 'no FFmpeg', timeout: 90_000 }, async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-sound-mix-')));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^OPENFILM_/i.test(key)));
    delete env.npm_command;
    Object.assign(env, {
      OPENFILM_HOME: join(dir, 'home'), OPENFILM_SHARED_HOME: join(dir, 'shared'), OPENFILM_LIBRARY: join(dir, 'library'),
      OPENFILM_EXPORTS: join(dir, 'exports'), OPENFILM_SKILLS: join(dir, 'Skills'), OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_STATS: '1',
      OPENFILM_EXAMPLES_INDEX: join(dir, 'examples.json'),
    });
    writeFileSync(env.OPENFILM_EXAMPLES_INDEX, '{"examples":[]}');
    const cwd = join(env.OPENFILM_LIBRARY, 'Mix');
    mkdirSync(join(cwd, '.openfilm'), { recursive: true });
    writeFileSync(join(cwd, '.openfilm', 'opened'), '');
    /* names that say nothing: a loud voice, a low one, a long tone, a short one */
    const speaker = fileURLToPath(new URL('../../packages/openfilm/library/pairs/mizai-dayi.mp3', import.meta.url));
    ffmpeg(['-i', speaker, '-ac', '1', '-ar', '48000', join(cwd, 'one.wav')]);
    ffmpeg(['-i', speaker, '-ac', '1', '-ar', '48000', '-af', 'volume=-12dB', join(cwd, 'two.wav')]);
    writeFileSync(join(cwd, 'three.wav'), mono(20, (x) => 0.5 * Math.sin(2 * Math.PI * 277 * x)));
    writeFileSync(join(cwd, 'four.wav'), mono(2, (x) => 0.5 * Math.sin(2 * Math.PI * 880 * x)));
    const film = join(cwd, 'film.html');
    const drawn = [{ volume: [[0, 1], [4, 0.3]] }];
    writeFileSync(film, filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'loud', src: 'one.wav', time: [0, 3] }, { id: 'later', src: 'one.wav', time: [3, 5.5], at: 3 }, { id: 'low', src: 'two.wav', at: 10, time: [0, 5.5] }] },
      { clips: [{ id: 'bed', src: 'three.wav' }, { id: 'curve', src: 'three.wav', at: 20, overrides: drawn }] },
      { clips: [{ id: 'ding', src: 'four.wav', at: 3 }] },
      { locked: true, clips: [{ id: 'kept', src: 'three.wav', volume: 0.7 }] },
    ] }));
    const run = (...args) => {
      const result = spawnSync(process.execPath, [bin, 'sound', 'mix', ...args], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
      assert.equal(result.status, 0, [result.stdout, result.stderr].join('\n'));
      return result.stdout;
    };
    const clips = () => Object.fromEntries(readFilmFile(readFileSync(film, 'utf8')).doc.tracks.flatMap((track) => track.clips).map((c) => [c.id, c]));
    const said = run('--target', '-20'), after = clips();
    assert.equal(after.loud.volume, after.later.volume, 'the pieces of one recording have one volume');
    assert.ok(Math.abs(20 * Math.log10((after.low.volume ?? 1) / (after.loud.volume ?? 1)) - 12) < 0.6, `the low voice comes up by the 12 dB it was lower: ${said}`);
    assert.deepEqual(clipAudio(after.bed), { duck: 10 });
    assert.ok(after.bed.volume < 0.5, 'music louder than the voices is turned down');
    assert.deepEqual([clipAudio(after.curve), clipVolumeKeys(after.curve), after.curve.volume], [{ duck: 10 }, drawn[0].volume, undefined], 'volume drawn by hand stays');
    assert.deepEqual([after.ding.volume, after.ding.overrides, after.kept.volume, after.kept.overrides], [undefined, undefined, 0.7, undefined], 'a short sound and a locked one stay');
    const text = readFileSync(film, 'utf8');
    assert.match(run('--target', '-20'), /nothing changed/i);
    assert.equal(readFileSync(film, 'utf8'), text, 'the second time there is nothing to do');
    run('--target', '-20', '--duck', '0');
    assert.equal(clipAudio(clips().bed), null);
  });

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { render } from '../actions.mjs';
import { look } from './look.mjs';
import { filmHtml } from './film-doc.mjs';
import { loudnessOf, loudnessText } from './loudness.mjs';
import { SHEET_BYTES } from './look-sheets.mjs';

test('render --review inspects the named delivery and measures the encoded audio without setting loudness', { timeout: 90_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.openfilm'));
  writeFileSync(join(dir, '.openfilm', 'opened'), '');
  writeFileSync(join(dir, '.openfilm', 'id'), 'test');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=160x90:rate=24:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-c:a', 'aac', join(dir, 'input.mp4')]);
  const source = filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'a', src: 'input.mp4', time: [0, 3] }, { id: 'b', src: 'input.mp4', time: [3, 6], at: 3 },
  ] }] });
  writeFileSync(join(dir, 'film.html'), source);
  const out = join(dir, 'my cut.mp4');
  const result = await render({ target: [dir, '0.5-5.5'], fps: 24, out, review: true, workers: 1 }, { cwd: dir, run: 'openfilm', say() {} });
  const lines = result.lines.join('\n');
  assert.equal(result.ok, true, lines);
  assert.match(lines, /my cut\.mp4 +160×90 · 5s · 24 fps · h264 · 1 audio track \(aac\) · 120 video frames decoded/);
  assert.ok(lines.includes(loudnessText(await loudnessOf(out)).replace(' LUFS', ' LUFS integrated')), lines);
  assert.match(lines, / · LRA [\d.]+ LU\b/);
  assert.match(lines, /includes --full/);
  assert.match(lines, /2 ch · 48000 Hz/);
  assert.doesNotMatch(lines, /Below −50/);
  assert.equal(readFileSync(join(dir, 'film.html'), 'utf8'), source);
  assert.equal(result.pictures.length, 1);
  const [sheet] = result.pictures;
  assert.ok(readFileSync(sheet).length <= SHEET_BYTES);
  const { times } = JSON.parse(readFileSync(join(dirname(sheet), 'frames.json'), 'utf8'));
  assert.ok([0, 59/24, 60/24, 119/24].every(time => times.includes(time)), 'first, last and both sides of the cut');
  const [red,,blue] = execFileSync('ffmpeg', ['-v', 'error', '-i', sheet, '-vf', 'scale=1:1:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  assert.ok(red > blue + 80, 'the sheet uses the original colour pictures');
});

test('one delivery scan locates quiet sections and retains every flag from the full scan', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'timeline.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    "color=black:size=160x90:rate=24:duration=24,drawbox=color=red:t=fill:enable='lt(mod(t,2),1)'",
    '-f', 'lavfi', '-i', "aevalsrc=exprs='between(t,0,3)*sin(2*PI*440*t)*0.1+gte(t,7)*sin(2*PI*220*t)*0.5':s=48000:d=24",
    '-c:v', 'libx264', '-c:a', 'aac', out]);
  const { lines, ok } = await look([out], { full: true, review: { total: 576, fps: 24, frames: [0, 575] } });
  const report = lines.join('\n');
  assert.equal(ok, true, report);
  assert.match(report, /Max short-term LUFS per 3s from 0s: -\d+/);
  assert.match(report, /Below −50 .*3(?:\.0\d*)?s–(?:6\.99\d*|7(?:\.0\d*)?)s/);
  assert.match(report, /black at .*21s–22s/);
  assert.doesNotMatch(report, /… and/);
  assert.ok(report.includes(loudnessText(await loudnessOf(out)).replace(' LUFS', ' LUFS integrated')), report);
});

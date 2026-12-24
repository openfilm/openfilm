import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFfprobeJson, FfprobeParseError } from './ffprobe-json.mjs';

const ANOMALY = '[0x7FFBEA50E6A4] ANOMALY: use of REX.w is meaningless (default operand size is 64)';
const TEXT = JSON.stringify({ format: { duration: '2.5' }, streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920 }, { codec_type: 'audio', codec_name: 'aac' }] }, null, 2);
const hasFfmpeg = (() => { try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('standard JSON parses exactly like JSON.parse', () => {
  assert.deepEqual(parseFfprobeJson(TEXT), JSON.parse(TEXT));
  assert.deepEqual(parseFfprobeJson(TEXT + '\n\r\n   '), JSON.parse(TEXT));
});

test('a trailing ANOMALY line after JSON is tolerated (LF and CRLF)', () => {
  assert.deepEqual(parseFfprobeJson(TEXT + '\n' + ANOMALY + '\n'), JSON.parse(TEXT));
  assert.deepEqual(parseFfprobeJson(TEXT.replace(/\n/g, '\r\n') + ANOMALY), JSON.parse(TEXT));
});

test('non-brace noise before and after the JSON object is tolerated by the brace slice', () => {
  assert.deepEqual(parseFfprobeJson('hook banner [non-json log]\n' + TEXT + '\n' + ANOMALY), JSON.parse(TEXT));
});

test('truncated JSON still fails with FfprobeParseError carrying a bounded tail', () => {
  const cut = '{\n  "format": { "duration": "2.5" },\n  "streams": [\n    { "codec_type": "vid';
  assert.throws(() => parseFfprobeJson(cut), (e) => {
    assert.ok(e instanceof FfprobeParseError && e instanceof SyntaxError);
    assert.ok(e.tail.includes('codec_type') && e.tail.length <= 200, e.tail);
    return true;
  });
});

test('a parse error redacts diagnostic fields before shortening its tail', () => {
  const broken = 'token=' + 'a'.repeat(250) + ' reply to contact@example.test';
  assert.throws(() => parseFfprobeJson(broken), (e) => {
    assert.ok(e instanceof FfprobeParseError);
    assert.equal(e.tail, 'token=(hidden) reply to (email)');
    assert.doesNotMatch(e.message, /a{20}|contact@example/);
    return true;
  });
});

test('empty/noise-only input fails as parse failure, and error tail is capped at 200 chars with the trailing line', () => {
  assert.throws(() => parseFfprobeJson(''), FfprobeParseError);
  assert.throws(() => parseFfprobeJson(ANOMALY), FfprobeParseError);
  const brokenWithTail = '{ "streams": [\n' + 'a'.repeat(400) + '\n' + ANOMALY;
  assert.throws(() => parseFfprobeJson(brokenWithTail), (e) => {
    assert.ok(e instanceof FfprobeParseError && e.tail.includes('ANOMALY') && e.tail.length <= 200, e.message);
    assert.ok(e.message.includes(ANOMALY.slice(0, 30)));
    return true;
  });
});

test('real ffprobe on a real clip parses identically with or without a trailing ANOMALY line', { skip: !hasFfmpeg && 'no ffprobe' }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-probe-json-unit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mp4 = join(dir, 'real.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=25:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4]);
  const raw = execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mp4], { encoding: 'utf8' });
  assert.deepEqual(parseFfprobeJson(raw), JSON.parse(raw));
  assert.deepEqual(parseFfprobeJson(raw + ANOMALY + '\n'), JSON.parse(raw));
});

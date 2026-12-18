import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gradeShot, gradeSlices } from './grade-delivery.mjs';

const picture = '<video src="a.mp4#t=1,3" style="--of-lut:url(one.cube)"></video>';
const second = '<video at="2" src="a.mp4#t=0,2" style="--of-lut:url(two.cube)"></video>';
const logo = '<section><img src="logo.png#t=0,4"></section>';
const track = contents => '<section>' + contents + '</section>';

test('the direct grade follows each source trim and the precise export interval', () => {
  const shot = gradeShot(logo + track(picture + second) + track('<audio src="sound.wav"></audio>'));
  assert.equal(shot.overlay.src, 'logo.png');
  const slices = gradeSlices(shot, 24, 12, 72);
  assert.deepEqual(slices.map(({ a,b,from }) => [a,b,from]), [[12,48,36],[48,84,0]]);
  assert.deepEqual(gradeSlices(shot, 24, 48, 48).map(({ from }) => from), [0]);
  assert.equal(gradeSlices(shot, 24, 0, 97), null);
  assert.equal(gradeSlices(gradeShot(track(picture.replace('#t=1,3',''))), 24, 7, 36)[0].from, 7);
});

test('ungraded footage requests a calibrated display transform and cannot conceal a custom style', () => {
  const plain = '<video src="hdr.mp4#t=0,2"></video>';
  const mix = gradeShot(track(plain + second));
  assert.deepEqual(gradeSlices(mix, 24, 0, 96).map(p => p.clip.src), ['hdr.mp4','a.mp4']);
  assert.equal(gradeShot(track(plain.replace('src=', 'style="filter:contrast(2)" src='))), null);
});

test('layouts with authored effects, captions, hidden content and non-static layers keep the normal compositor', () => {
  for (const html of [
    track(picture.replace('style=', 'speed="2" style=')), track(picture.replace('url(one.cube)', 'url(one.cube);opacity:.9')),
    track(picture.replace('url(one.cube)', 'url(one.cube);--of-stabilize:60')),
    track(picture).replace('section>', 'section hidden>'), track(picture) + logo,
    logo.replace('.png', '.jpg') + track(picture), logo.replace('<img ', '<img style="left:4px" ') + track(picture),
    track(picture) + '<section><iframe src="title.html"></iframe></section>',
    '<style>section {opacity:.5}</style>' + track(picture), track(picture) + '<script></script>',
    '<track kind="captions" src="captions.vtt">' + track(picture),
  ]) assert.equal(gradeShot(html), null, html);
});

test('no partial frames, gaps, overlaps or short flashes are lost at the cut', () => {
  for (const next of ['1.5','2.001','2.5']) {
    const shot = gradeShot(track(picture) + track(second.replace('at="2"', 'at="' + next + '"')));
    assert.ok(!shot || !gradeSlices(shot, 24, 0, 96));
  }
  assert.equal(gradeSlices(gradeShot(track(picture + second)), 24, 0, 51), null);
  assert.equal(gradeSlices(gradeShot(track(picture.replace('1,3','1.02,3'))), 24, 0, 24), null);
  assert.equal(gradeSlices(gradeShot(logo.replace('0,4','0,1') + track(picture)), 24, 0, 48), null);
});

test('the desktop and CLI renderer can deliver two graded shots, a transparent card and audio without page captures',
  { skip: process.env.OPENFILM_REQUIRE_NATIVE_GRADE !== '1', timeout: 90000 }, async t => {
    const { render } = await import('./render.mjs');
    const dir = await mkdtemp(join(tmpdir(), 'openfilm-多段-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const run = (program, args) => execFileSync(program, ['-v','error', ...args],
      { cwd: dir, windowsHide: true, timeout: 15000, encoding: 'utf8' });
    run('ffmpeg', ['-f','lavfi','-i','testsrc2=size=1280x720:rate=24:duration=3',
      '-f','lavfi','-i','sine=frequency=440:duration=3','-c:a','aac','-c:v','libx264','-g','48','-bf','2',
      '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv',
      '-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0','a.mp4']);
    run('ffmpeg', ['-f','lavfi','-i','color=c=black@0:s=1280x720,format=rgba,drawbox=x=60:y=80:w=210:h=100:c=red@0.5:t=fill:replace=1',
      '-frames:v','1','-threads:v','1','logo.png']);
    for (const [name, green] of [['one', .8], ['two', .3]]) {
      const rows = Array.from({length: 8}, (_, i) => [i & 1, (i >> 1 & 1) * green, i >> 2].join(' '));
      await writeFile(join(dir, name + '.cube'), ['LUT_3D_SIZE 2', ...rows, ''].join('\n'));
    }
    await writeFile(join(dir, 'film.html'), '<meta name="viewport" content="width=2560,height=1440">' + logo + track(picture + second));
    const out = join(dir, 'export.mp4');
    const result = await render([dir, '0-4'], { out, fps: 24, scale: .5 });
    assert.equal(result.drawing.gradeFrames, 96);
    assert.equal(result.drawing.gradeOverlayFrames, 96);
    assert.ok(!result.drawing.captures);
    const { streams } = JSON.parse(run('ffprobe', ['-show_streams','-of','json',out]));
    assert.equal(streams.find(s => s.codec_type === 'video').nb_frames, '96');
    assert.ok(streams.some(s => s.codec_type === 'audio'));
  });

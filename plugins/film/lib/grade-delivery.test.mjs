import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { layersOf } from './direct.mjs';
import { gradeShot, gradeSlices } from './grade-delivery.mjs';

const picture = '<video src="a.mp4#t=1,3" style="--of-lut:url(one.cube)"></video>';
const second = '<video at="2" src="a.mp4#t=0,2" style="--of-lut:url(two.cube)"></video>';
const logo = '<section><img src="logo.png#t=0,4"></section>';
const track = contents => '<section>' + contents + '</section>';

test('the direct grade follows each source trim and the precise export interval', () => {
  const shot = gradeShot(logo + track(picture + second) + track('<audio src="sound.wav"></audio>'));
  assert.equal(shot.overlays[0].src, 'logo.png');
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

const lut = '--of-lut: url(looks/shot.ctf) url(looks/match.ctf)';
const shotFile = '--of-shot-file: a looks%2Fshot.ctf';
const matchFile = '--of-match-file: a looks%2Fmatch.ctf';
const graded = style => `<video id="a" src="a.mp4#t=0,2" style="${style}"></video>`;

for (const markers of [shotFile, matchFile, `${shotFile}; ${matchFile}`]) {
  test(`direct grade keeps the LUT chain with ${markers}`, () => {
    const shot = gradeShot(track(graded(`${lut}; ${markers}`)));
    assert.ok(shot);
    assert.deepEqual(gradeSlices(shot, 24, 0, 48), gradeSlices(gradeShot(track(graded(lut))), 24, 0, 48));
  });
}

test('grade ownership never hides other custom properties or visual effects', () => {
  for (const extra of ['--of-shot-file-extra: a', '--of-unknown: 1', '--of-stabilize: 60', 'filter: contrast(2)', 'opacity: .5', lut]) {
    assert.equal(gradeShot(track(graded(`${shotFile}; ${lut}; ${extra}; ${matchFile}`))), null, extra);
  }
});

test('direct segments request the same graded copy with either ownership marker but skip effects', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'of-grade-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'a.mp4'), '');
  const page = { evaluate: async () => ({ depth: 'none', spans: [{ id: 'a', at: 0, end: 2, w: 640, h: 360 }],
    tracks: [[{ tag: 'VIDEO', plain: true, fit: 'contain', rect: [0, 0, 640, 360] }]] }) };
  const requests = async style => {
    const calls = [];
    const timeline = '<meta name="viewport" content="width=640,height=360">' + track(graded(style));
    await layersOf({ page }, dir, 'film.html', (file, luts) => { calls.push(luts); return null; }, timeline);
    return calls;
  };
  const expected = [[join(dir, 'looks/shot.ctf'), join(dir, 'looks/match.ctf')]];
  assert.deepEqual(await requests(lut), expected);
  for (const extra of ['--of-match-file-extra: a', '--of-stabilize: 60', '--fx-blur: 2']) {
    assert.deepEqual(await requests(`${lut}; ${shotFile}; ${extra}`), [], extra);
  }
  for (const style of [`${lut}; ${shotFile}`, `${matchFile}; ${lut}`, `${shotFile}; ${lut}; ${matchFile}`]) {
    assert.deepEqual(await requests(style), expected, style);
  }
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
  assert.equal(gradeSlices(gradeShot(logo.replace('0,4','0,1.125') + track(picture)), 24, 0, 48), null);
});

test('timed PNGs split only the visible intervals and follow source offsets on both sides of each cut', () => {
  const images = track('<img at="1" src="first.png#t=0,1"><img at="2" src="second.png#t=0,1">');
  const film = track(picture + second);
  const plan = gradeSlices(gradeShot(images + film), 24, 0, 96);
  assert.deepEqual(plan.map(p => [p.a, p.b, p.from, p.overlay]), [
    [0, 24, 24, undefined], [24, 48, 48, 'first.png'], [48, 72, 0, 'second.png'], [72, 96, 24, undefined],
  ]);
  assert.deepEqual(gradeSlices(gradeShot(images + film), 24, 24, 48), plan.slice(1, 3));
  assert.equal(gradeSlices(gradeShot(images + logo + film), 24, 0, 96), null);
  assert.equal(gradeSlices(gradeShot(images.replace('at="1"', 'at="0.999"') + film), 24, 0, 96), null);
});

test('short adjacent edits coalesce only across an uninterrupted identical picture clock and look', () => {
  const edit = Array.from({ length: 8 }, (_, n) =>
    `<video id="s${n}" at="${n/2}" src="a.mp4#t=${n/2},${n/2+.5}" volume="${n%2}" style="--of-lut:url(one.cube)"></video>`).join('');
  const slices = text => gradeSlices(gradeShot(track(text)), 24, 0, 96);
  assert.deepEqual(slices(edit).map(p => [p.a,p.b,p.from]), [[0,96,0]]);
  for (const changed of [edit.replace('a.mp4', 'b.mp4'), edit.replace('one.cube', 'two.cube'),
    edit.replace('0,0.5', '2,2.5')]) assert.equal(slices(changed), null);
});

test('editor frame splits and audio automation can keep a continuous picture without rounding a near miss', () => {
  const edge = 31 / 30;
  const edit = (at, from, to) => '<video data-openfilm-frame-cut="30" at="' + at + '" src="a.mp4#t=' + from + ',' + to
    + '" style="--of-lut:url(one.cube)" overrides=\'[{"volume":[[0,1],[2,0.5]]}]\'></video>';
  const cut = track(edit(0, 0, edge) + edit(edge, edge, 2));
  const plan = gradeSlices(gradeShot(cut), 30, 0, 60);
  assert.deepEqual(plan.map(p => [p.a,p.b,p.from]), [[0,60,0]]);
  assert.equal(gradeSlices(gradeShot(cut.replace('at="' + edge, 'at="' + (edge + 1e-8))), 30, 0, 60), null);
  assert.equal(gradeShot(cut.replace('"volume":', '"fade":[0.2,0],"volume":')), null);
  assert.equal(gradeShot(cut.replace('<video ', '<video data-unknown="layer" ')), null);
});

test('grade ownership keeps the same composed frames between two plain shots',
  { skip: process.env.OPENFILM_REQUIRE_NATIVE_GRADE !== '1', timeout: 90000 }, async t => {
    const { render } = await import('./render.mjs');
    const dir = await mkdtemp(join(tmpdir(), 'of-grade-compose-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args], { cwd: dir, encoding: 'utf8' });
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=2', '-c:v', 'libx264',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', 'a.mp4');
    const rows = Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1 & 1) * .6, i >> 2].join(' '));
    await writeFile(join(dir, 'one.cube'), ['LUT_3D_SIZE 2', ...rows, ''].join('\n'));
    const frames = async (name, markers) => {
      const out = join(dir, name + '.mp4');
      await writeFile(join(dir, 'film.html'), '<meta name="viewport" content="width=640,height=360">' + track(
        '<video id="first" src="a.mp4#t=0,2"></video>' +
        `<video id="a" at="2" src="a.mp4#t=0,2" style="--of-lut:url(one.cube)${markers}"></video>` +
        '<video id="last" at="4" src="a.mp4#t=0,2"></video>'));
      await render([dir], { out, fps: 25, hardware: false, workers: 1, onProgress() {} });
      return ffmpeg('-i', out, '-an', '-pix_fmt', 'rgb24', '-f', 'hash', '-');
    };
    const reference = await frames('chain', '');
    assert.equal(await frames('tagged', '; --of-shot-file: a one.cube'), reference);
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

    // A single timed title crosses the cut from a user grade to a
    // calibrated, ordinary SDR picture. Keep sound continuous across it.
    const title = logo.replace('<img ', '<img at="1" ').replace('0,4','0,2');
    const plain = second.replace(' style="--of-lut:url(two.cube)"', '');
    await writeFile(join(dir, 'film.html'), '<meta name="viewport" content="width=1280,height=720">' + title + track(picture + plain));
    const cross = join(dir, 'cross.mp4');
    const timed = await render([dir, '0-4'], { out: cross, fps: 24 });
    assert.equal(timed.drawing.gradeFrames, 96);
    assert.equal(timed.drawing.gradeOverlayFrames, 48);
    const times = JSON.parse(run('ffprobe', ['-select_streams','v:0','-show_entries','frame=pts_time','-of','json',cross])).frames;
    assert.deepEqual(times.map(f => +f.pts_time), Array.from({length:96}, (_, i) => +(i / 24).toFixed(6)));
    const audio = path => run('ffmpeg', ['-i',path,'-map','0:a','-c','copy','-f','hash','-']);
    assert.equal(audio(cross), audio(out));

    // Real editor cuts can be shorter than a hardware job. Sound still
    // observes each clip's envelope when the picture spans both clips.
    const edge = 13 / 24;
    const cut = (at, to, gain) => `<video at="${at}" data-openfilm-frame-cut="24" src="a.mp4#t=${at},${to}"
      style="--of-lut:url(one.cube)" overrides='[{"volume":[[0,${gain}],[2,1]]}]'></video>`;
    await writeFile(join(dir, 'film.html'), '<meta name="viewport" content="width=1280,height=720">'
      + track(cut(0, edge, 0.4) + cut(edge, 2, 0.9)));
    const split = join(dir, 'split.mp4'), reference = join(dir, 'reference.mp4');
    const stitched = await render([dir, '0-2'], { out: split, fps: 24 });
    assert.equal(stitched.drawing.gradeFrames, 48);
    assert.equal(stitched.drawing.gradeOverlayFrames, 0);
    await render([dir, '0-2'], { out: reference, fps: 24, metal: false });
    assert.equal(audio(split), audio(reference));
  });

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { planNleTimeline, probeSource, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { otioDocument } from './otio.mjs';
import { OPEN_IN_BLENDER } from './otio-blender.mjs';

/** Every object of an OTIO document, depth first. @param {any} node */
const walk = (node) => [node].concat(Array.isArray(node) ? node.flatMap(walk)
  : typeof node === 'object' && node ? Object.values(node).flatMap(walk) : []);
import { jianyingDraft } from './jianying.mjs';
import { createExports } from './exports.mjs';
import { filmHtml } from '../lib/film-doc.mjs';

const facts = { w: 160, h: 90, duration: 12, fps: 30, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
const picture = { id: 'shot', kind: 'video', src: 'camera.webm', path: '/p/camera.webm', at: 1, end: 4, from: 2, speed: 2, track: 0,
  hidden: false, facts };
const sound = { id: 'sound', src: picture.src, path: picture.path, at: 1, from: 2, to: 8, speed: 2, volume: 0.4, enabled: true,
  role: 'footage', picture: 'shot', facts, track: 0 };
const sourcePlan = (options = {}, p = picture) => planNleTimeline({ stage: { w: 160, h: 90 }, duration: 4, pictures: [p], sounds: [sound] },
  { title: 'Source', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', footage: 'source', ...options });

function tailPlan({ duration, from, to = duration, speed = 1, fps = 30, sourceFps = 30 }) {
  const media = { src: 'take.mp4', path: '/p/take.mp4', facts: { ...facts, duration, fps: sourceFps }, at: 0, from, speed };
  const end = (to - from) / speed;
  return planNleTimeline({ stage: { w: 160, h: 90 }, duration: end, pictures: [{ ...picture, ...media, end }],
    sounds: [{ ...sound, ...media, to }] },
  { title: 'Tail', fps, audio: 'clips', audioTracks: 'source', media: 'copy', mediaDir: '/out/media', footage: 'auto', editable: true });
}

test('a slow last frame keeps both the picture and its recording on the original timeline cuts', () => {
  for (const [duration, from, speed, frames] of [[73.955011, 73.944, 0.1, 3], [1, 0.983, 0.25, 2], [1, 0.99, 0.5, 1]]) {
    const plan = tailPlan({ duration, from, speed });
    assert.equal(plan.durationFrames, frames);
    assert.equal(plan.video.length, 1);
    assert.equal(plan.audio.length, 1);
    for (const track of [...plan.video, ...plan.audio]) {
      const [clip] = track.clips;
      assert.deepEqual([clip.start, clip.end], [0, frames]);
      assert.ok(clip.in < clip.out && clip.out <= plan.files[0].durationFrames);
    }
    assert.match(fcpxmlDocument(plan), new RegExp('duration="' + frames + '/30s"'));
    for (const app of ['jianying', 'capcut']) {
      const { info } = jianyingDraft(plan, { app, name: 'Tail', root: '/out', folder: '/out/Tail' });
      assert.equal(info.tracks.length, 1);
      const [segment] = info.tracks[0].segments;
      assert.equal(segment.volume, sound.volume);
      assert.equal(segment.target_timerange.duration, Math.round(frames * 1e6 / 30));
      const source = segment.source_timerange;
      assert.equal(source.start, Math.round(from * 1e6));
      assert.ok(source.duration > 0 && source.start + source.duration <= Math.round(duration * 1e6));
    }
  }
});

test('a 60 fps cut in the final 24 fps frame has a playable source range in XML and OTIO', () => {
  const plan = tailPlan({ duration: 1, from: 0.983, fps: 60, sourceFps: 24 });
  const cuts = [...xmemlDocument(plan).matchAll(/<in>(\d+)<\/in>\s*<out>(\d+)<\/out>/g)];
  assert.ok(cuts.length >= 2);
  for (const cut of cuts) assert.deepEqual(cut.slice(1), ['23', '24']);
  for (const track of otioDocument(plan).tracks.children) {
    const [clip] = track.children;
    assert.equal(clip.source_range.start_time.value, 23);
    const { duration } = clip.source_range;
    assert.equal(duration.value / duration.rate, 1 / 60);
  }
});

test('the original source length does not grow when converted through a slower edit rate', () => {
  const plan = tailPlan({ duration: 3 / 60, from: 0, fps: 30, sourceFps: 60 });
  const xml = xmemlDocument(plan);
  assert.match(xml, /<end>2<\/end>\s*<in>0<\/in>\s*<out>3<\/out>/);
  assert.match(xml, /<file [^>]*>[\s\S]*?<duration>3<\/duration>/);
  for (const track of otioDocument(plan).tracks.children) {
    const [clip] = track.children;
    assert.equal(clip.media_references.MAIN.available_range.duration.value, 3);
    assert.equal(clip.source_range.duration.value, 3);
  }
});

test('an accepted tail keeps its timeline edge without extending the source or inventing a cut past EOF', () => {
  const plan = tailPlan({ duration: 1, from: 0, to: 1.05, fps: 60 });
  assert.equal(plan.files[0].durationFrames, 60);
  for (const track of [...plan.video, ...plan.audio]) {
    const [clip] = track.clips;
    assert.deepEqual([clip.end, clip.out], [63, 60]);
  }
  for (const from of [1, 1.01]) {
    const invalid = tailPlan({ duration: 1, from, to: 1.05, fps: 60 });
    assert.deepEqual([invalid.video, invalid.audio], [[], []]);
  }
});

test('original mode keeps plain retimed video as one complete source, without rendering or transcoding', () => {
  for (const media of ['link', 'copy']) {
    const plan = sourcePlan({ media });
    assert.equal(plan.files.length, 1);
    assert.equal(plan.files[0].job.kind, media);
    assert.equal(plan.files[0].durationFrames, 360);
    assert.deepEqual(plan.video[0].clips[0], {
      id: plan.video[0].clips[0].id, name: 'shot', fileId: plan.files[0].id,
      start: 30, end: 120, in: 60, out: 240, speed: 2, enabled: true, linkGroup: `link-${plan.video[0].clips[0].id}`,
    });
    assert.equal(plan.audio[0].clips[0].fileId, plan.files[0].id);
    if (media === 'link') assert.equal(plan.files[0].path, picture.path);
    const xml = xmemlDocument(plan);
    assert.match(xml, /<parameterid>speed<\/parameterid>\s*<name>speed<\/name>\s*<value>200<\/value>/);
    assert.match(xml, /<duration>360<\/duration>/);
    const { info } = jianyingDraft(plan, { name: 'Source', folder: '/out', root: '/' });
    assert.deepEqual(info.tracks[0].segments[0].source_timerange, { start: 2_000_000, duration: 6_000_000 });
    assert.equal(info.tracks[0].segments[0].speed, 2);
  }
});

test('FCPXML retimes original video and its paired sound once, with unrelated connections on the sequence clock', () => {
  const plan = sourcePlan({ audioTracks: 'source' });
  const xml = fcpxmlDocument(plan, { cues: [{ startMs: 2000, durMs: 500, text: 'Still at two seconds' }] });
  assert.match(xml, /<video[^>]*offset="60\/30s" start="30\/30s" duration="90\/30s"/);
  assert.match(xml, /<timept time="180\/30s" value="360\/30s" interp="linear"/);
  assert.match(xml, /<audio[^>]*offset="60\/30s" start="60\/30s" duration="180\/30s"/);
  assert.equal((xml.match(/<timeMap /g) ?? []).length, 1, 'paired sound inherits the picture retime');
  assert.match(xml, /<title[^>]*offset="90\/30s"/);
});

test("a song with its cover picture in it is a sound in every editor's project", { timeout: 60_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-nle-cover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cover = join(root, 'cover.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=64x64', '-frames:v', '1', cover]);
  for (const [name, codec, job] of [['song.mp3', 'libmp3lame', 'copy'], ['song.m4a', 'aac', 'copy'], ['song.flac', 'flac', 'transcode']]) {
    const path = join(root, name);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', '-i', cover, '-map', '0', '-map', '1', '-c:a', codec, '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic', path]);
    const found = await probeSource(path);
    assert.deepEqual([found.hasVideo, found.hasAudio, found.w, found.h], [false, true, undefined, undefined], name);
    const plan = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 1, pictures: [],
      sounds: [{ id: 'music', src: name, path, at: 0, from: 0, to: 1, speed: 1, volume: 1, enabled: true, role: 'music', facts: found }] },
    { title: 'Song', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
    assert.deepEqual([plan.files.length, plan.files[0].job.kind, plan.files[0].video], [1, job, undefined], name);
    assert.doesNotMatch(fcpxmlDocument(plan), /hasVideo/, name);
    const { info } = jianyingDraft(plan, { name: 'Song', folder: '/out', root: '/' });
    assert.deepEqual([info.materials.videos.length, info.materials.audios.length], [0, 1], name);
  }
});

test('pages still render in original mode; the existing render mode retains its behavior', () => {
  assert.ok(sourcePlan({}, { ...picture, kind: 'page', facts: null }).files.some((file) => file.job.kind === 'render'));
  assert.ok(sourcePlan({ footage: 'render' }, { ...picture, styled: true }).files.some((file) => file.job.kind === 'render'));
});

test('original mode keeps picture effects, retaining complete footage and its separate editable sound', () => {
  for (const change of [{ styled: true }, { faded: true }, { box: { r: 25 } }]) {
    const plan = sourcePlan({}, { ...picture, ...change });
    const shot = plan.video[0].clips[0];
    const rendered = plan.files.find((f) => f.id === shot.fileId);
    assert.deepEqual(rendered.job, { kind: 'render', clip: 'shot', frames: 90 });
    assert.deepEqual([shot.start, shot.end, shot.in, shot.out, shot.speed], [30, 120, 0, 90, undefined]);
    const original = plan.files.find((f) => f.path === picture.path);
    assert.equal(original.durationFrames, 360);
    const audio = plan.audio[0].clips[0];
    assert.equal(audio.fileId, original.id);
    assert.deepEqual([audio.start, audio.end, audio.in, audio.out, audio.speed], [30, 120, 60, 240, 2]);
  }
});

test('draft plans embed the original sound in rendered footage with the rendered source clock', () => {
  for (const footage of ['auto', 'source', 'render']) {
    const plan = sourcePlan({ embeddedAudio: true, editable: true, footage }, { ...picture, styled: true });
    const shot = plan.video[0].clips[0];
    const file = plan.files.find((f) => f.id === shot.fileId);
    const audio = plan.audio[0].clips[0];
    assert.ok(file.audio, 'the rendered video has its own sound');
    assert.equal(audio.fileId, shot.fileId);
    assert.equal(audio.linkGroup, shot.linkGroup);
    assert.deepEqual([audio.start, audio.end, audio.in, audio.out, audio.speed], [shot.start, shot.end, shot.in, shot.out, shot.speed]);
    assert.deepEqual(file.job.audio, footage === 'render'
      ? { path: picture.path, from: 0, to: 12, speed: 1 }
      : { path: picture.path, from: 2, to: 8, speed: 2 });
    const { info } = jianyingDraft(plan, { name: 'Source', folder: '/out', root: '/' });
    assert.equal(info.tracks.filter((t) => t.type === 'audio').length, 0);
    assert.equal(info.tracks[0].segments[0].volume, 0.4);
  }
});

test('draft embedding preserves explicitly detached audio, stems and silent footage', () => {
  const p = { ...picture, styled: true };
  const film = { stage: { w: 160, h: 90 }, duration: 4, pictures: [p], sounds: [{ ...sound, picture: undefined }] };
  const options = { title: 'Source', fps: 30, audio: 'clips', media: 'link', mediaDir: '/out/media', embeddedAudio: true, editable: true, footage: 'auto' };
  const detached = planNleTimeline(film, options);
  const draft = jianyingDraft(detached, { name: 'Detached', folder: '/out', root: '/' }).info;
  assert.equal(draft.tracks[0].segments[0].volume, 0);
  assert.equal(draft.tracks.find((t) => t.type === 'audio').segments[0].volume, 0.4);
  assert.equal(detached.files.find((f) => f.job.kind === 'render').job.audio, undefined);

  const stems = sourcePlan({ ...options, audio: 'stems', stems: ['footage'] }, p);
  assert.equal(stems.files.find((f) => f.job.kind === 'render').job.audio, undefined);
  assert.equal(stems.audio[0].clips[0].linkGroup, undefined);
  const silent = planNleTimeline({ ...film, sounds: [] }, options);
  assert.equal(silent.files.find((f) => f.job.kind === 'render').audio, undefined);
  assert.equal(silent.audio.length, 0);
});

test('reused originals stay one full file, and disabled clips and fractional speeds remain editable', () => {
  const plan = planNleTimeline({ stage: { w: 160, h: 90 }, duration: 9, sounds: [], pictures: [
    picture, { ...picture, id: 'again', at: 5, end: 9, from: 1, speed: 0.5, hidden: true },
  ] }, { title: 'Reused', fps: 29.97, audio: 'clips', media: 'link', mediaDir: '/out', footage: 'source' });
  assert.equal(plan.files.length, 1);
  assert.equal(plan.files[0].durationFrames, Math.round(12 * plan.rate.fps));
  const clips = plan.video[0].clips;
  assert.equal(clips[1].enabled, false);
  assert.equal(clips[1].speed, 0.5);
  assert.equal(clips[1].in, Math.round(plan.rate.fps));
  assert.equal(clips[1].fileId, clips[0].fileId);
  assert.equal((xmemlDocument(plan).match(/<effectid>timeremap<\/effectid>/g) ?? []).length, 2);
  assert.equal((fcpxmlDocument(plan).match(/<timeMap /g) ?? []).length, 2);
});

test('original XML keeps sequence placement on the sequence clock and source cuts on the native frame clock', () => {
  const plan = sourcePlan({}, { ...picture, facts: { ...facts, fps: 60 } });
  const xml = xmemlDocument(plan);
  assert.match(xml, /<start>30<\/start>\s*<end>120<\/end>\s*<in>120<\/in>\s*<out>480<\/out>/);
  assert.match(xml, /<file[^>]*>[\s\S]*?<timebase>60<\/timebase>[\s\S]*?<duration>720<\/duration>/);
});

test('the .otio keeps one file per clip: source ranges on the native clock, at the exact 29.97 rate', () => {
  const plan = sourcePlan({ fps: 29.97 }, { ...picture, facts: { ...facts, fps: 60 } });
  const doc = otioDocument(plan);
  const clips = walk(doc).filter((n) => n?.OTIO_SCHEMA === 'Clip.2');
  assert.equal(clips.length, 2, 'the picture and its own sound');
  for (const clip of clips) {
    /* the plan's source range is on the sequence clock (two seconds into the file: sixty frames at 29.97); the writer
       writes it as that file's own frames at its native 60 fps: one hundred twenty. The clip plays six seconds of the
       file at 2× in three on the timeline, and a clip lasts on its track what its duration says (time effects do not
       change it): one hundred eighty, its time warp saying how fast */
    assert.equal(clip.source_range.start_time.rate, 60);
    assert.equal(clip.source_range.start_time.value, Math.round(2 * 60));
    assert.equal(clip.source_range.duration.value, Math.round(3 * 60));
    assert.equal(clip.effects[0].time_scalar, 2);
    assert.equal(clip.media_references.MAIN.OTIO_SCHEMA, 'ExternalReference.1');
  }
  /* the timeline's own clock stays the exact NTSC rate */
  assert.equal(doc.global_start_time.rate, (30 * 1000) / 1001);
});

test('a clip marker on source-backed media is emitted in the file’s native frames', () => {
  const plan = sourcePlan({ fps: 29.97 }, { ...picture, facts: { ...facts, fps: 60 } });
  const doc = otioDocument(plan, { markers: [{ id: 'm', t: 4, clip: 'shot', color: 'red' }] });
  const withMarker = walk(doc).flatMap((n) => n?.OTIO_SCHEMA === 'Clip.2' && n.markers.length ? [n] : []);
  assert.equal(withMarker.length, 1, 'the marker sits on the picture’s clip');
  const [marker] = withMarker[0].markers;
  /* four film seconds are one hundred twenty frames on the plan's clock, where the clip's used range starts: written
     as the 60 fps file's own — two hundred forty of them, one hundred twenty past source_range.start_time */
  assert.equal(marker.marked_range.start_time.value, Math.round(4 * plan.rate.fps / plan.rate.fps * 60) - withMarker[0].source_range.start_time.value);
  assert.equal(marker.marked_range.start_time.rate, 60);
});

let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }
test('actual XML, FCPXML and drafts link originals or copy byte-identical complete media, retaining source handles', { skip: !ffmpeg, timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-nle-source-'));
  const saved = { home: process.env.OPENFILM_HOME, exports: process.env.OPENFILM_EXPORTS };
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  const root = join(scratch, 'project');
  try {
    await mkdir(join(root, 'assets'), { recursive: true });
    const original = join(root, 'assets', 'Camera Original.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=12',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', original]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
      { id: 'shot', src: 'assets/Camera Original.mp4', at: 1, time: [2, 8], speed: 2,
        box: { x: 10, y: 10, w: 140, h: 70 } },
      { id: 'tail', src: 'assets/Camera Original.mp4', at: 4, time: [11.9, 12.012] },
    ] }] }));
    const digest = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');
    const hash = await digest(original);
    const exports = createExports({ drafts: () => null });
    assert.throws(() => exports.start({ id: 'p', name: 'Invalid', path: root }, { kind: 'nle', footage: 'invalid' }), /footage: source or render/);
    assert.equal(exports.list('p').length, 0);
    for (const format of ['xml', 'fcpxml', 'otio', 'jianying', 'capcut']) for (const media of ['link', 'copy']) {
      const job = exports.start({ id: 'p', name: `Original ${format} ${media}`, path: root }, { kind: 'nle', format, media, audio: 'clips' });
      let done;
      for (let tries = 0; tries < 1000; tries++) {
        done = exports.list('p').find((one) => one.id === job.id);
        if (['done', 'failed', 'cancelled'].includes(done.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(done.status, 'done', done.error);
      const text = await readFile(done.out, 'utf8');
      const moveNote = join(dirname(done.out), 'Moving the draft.txt');
      if (format === 'capcut' && media === 'copy') {
        const note = await readFile(moveNote, 'utf8');
        assert.match(note, /manually relink them to the copies in media/);
        assert.ok(note.includes('手动重新链接到 media'));
      } else assert.ok(!(await readdir(dirname(done.out))).includes('Moving the draft.txt'));
      const sources = done.outputs.filter((file) => /\.mp4$/i.test(file));
      assert.ok(!done.outputs.some((file) => /\.(mov|wav)$/i.test(file)), 'no clip rendering or audio segmentation');
      if (media === 'copy') {
        assert.equal(sources.length, 1);
        assert.equal(await digest(sources[0]), hash, 'copies the entire untouched source');
      } else {
        assert.equal(sources.length, 0);
        const linked = format === 'xml' ? /<pathurl>([^<]+)<\/pathurl>/.exec(text)?.[1]
          : format === 'fcpxml' ? /<media-rep[^>]*src="([^"]+)"/.exec(text)?.[1]
            : format === 'otio' ? JSON.parse(text).tracks.children[0].children.find((c) => c.OTIO_SCHEMA === 'Clip.2').media_references.MAIN.target_url
              : JSON.parse(text).materials.videos[0].path;
        assert.ok(linked);
        /* the .otio names media it wrote beside itself by a relative path, which is what an importer joins with the
           .otio's folder; a linked original outside the folder keeps its own path. The xmeml writer's pathurl is a file
           URL; the other writers point at the original where it lies. */
        const from = format === 'otio' && !isAbsolute(linked) ? join(dirname(done.out), linked)
          : linked.startsWith('file:') ? fileURLToPath(linked) : linked;
        assert.equal(await realpath(from), await realpath(original));
      }
      if (format === 'jianying' || format === 'capcut') {
        const draft = JSON.parse(text);
        const [clip, tail] = draft.tracks.find((track) => track.type === 'video').segments;
        assert.deepEqual(tail.source_timerange, { start: 11_900_000, duration: 100_000 });
        assert.deepEqual(tail.target_timerange, { start: 4_000_000, duration: 100_000 });
        assert.deepEqual(clip.source_timerange, { start: 2_000_000, duration: 6_000_000 });
        assert.equal(clip.speed, 2);
        assert.equal(draft.materials.videos[0].duration, 12_000_000);
      } else if (format === 'otio') {
        const launcher = join(dirname(done.out), OPEN_IN_BLENDER);
        assert.equal(done.outputs.includes(launcher), process.platform === 'darwin' && media === 'copy');
        if (done.outputs.includes(launcher)) {
          execFileSync('/bin/sh', ['-n', launcher]);
          assert.match(await readFile(join(dirname(done.out), 'notes.txt'), 'utf8'), /Open in Blender\.command/);
        }
        const doc = JSON.parse(text);
        const clip = walk(doc).find((n) => n?.OTIO_SCHEMA === 'Clip.2');
        const tail = walk(doc).find((n) => n?.OTIO_SCHEMA === 'Clip.2' && n.name === 'tail');
        assert.deepEqual([tail.source_range.start_time.value, tail.source_range.duration.value], [357, 3]);
        /* the 2× clip plays six seconds of its file in three on the timeline: three seconds long, from two in */
        assert.deepEqual([clip.source_range.start_time.value, clip.source_range.duration.value], [60, 90]);
        assert.equal(clip.effects[0].time_scalar, 2);
        assert.equal(walk(doc).find((n) => n?.OTIO_SCHEMA === 'ExternalReference.1').available_range.duration.value, 360);
      } else {
        assert.match(text, format === 'xml' ? /<duration>360<\/duration>/ : /duration="360\/30s"/);
        assert.match(text, format === 'xml' ? /<name>tail<\/name>[\s\S]*?<in>357<\/in>\s*<out>360<\/out>/
          : /<clip [^>]*name="tail"[^>]*start="357\/30s" duration="3\/30s"/);
      }
    }
    assert.equal(await digest(original), hash, 'export never alters the original');
    assert.deepEqual(await readdir(join(root, 'assets')), ['Camera Original.mp4']);
  } finally {
    for (const [key, value] of [['OPENFILM_HOME', saved.home], ['OPENFILM_EXPORTS', saved.exports]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

const blender = process.env.OPENFILM_TEST_BLENDER;
test('a copied OTIO opened in Blender 5.3 repeats trimmed source frames at twice the movie rate', {
  skip: process.platform !== 'darwin' || !ffmpeg || !blender,
  timeout: 120_000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-blender-rate-'));
  try {
    const movie = join(root, 'grays.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=64x48:r=30',
      '-vf', 'geq=lum=16+24*N:cb=128:cr=128', '-frames:v', '8', '-threads', '1',
      '-c:v', 'prores_ks', '-pix_fmt', 'yuv422p10le', movie]);
    const source = { ...picture, id: 'grays', src: 'grays.mov', path: movie, at: 0, end: 4 / 30,
      from: 2 / 30, speed: 1, facts: { w: 64, h: 48, duration: 8 / 30, fps: 30, hasVideo: true, hasAudio: false } };
    const helper = fileURLToPath(new URL('./otio-blender.py', import.meta.url));
    const levels = [];
    for (const fps of [30, 60]) {
      const directory = join(root, String(fps));
      await mkdir(directory);
      const plan = planNleTimeline({ stage: { w: 64, h: 48 }, duration: 4 / 30, pictures: [source], sounds: [] },
        { title: 'Grays', fps, audio: 'clips', audioTracks: 'source', media: 'copy', mediaDir: join(directory, 'media'), footage: 'source' });
      await mkdir(join(directory, 'media'));
      await writeFile(plan.files[0].path, await readFile(movie));
      const document = join(directory, 'grays.otio');
      await writeFile(document, JSON.stringify(otioDocument(plan, { mediaBase: directory })));
      const render = [
        'import bpy',
        'scene = bpy.context.scene',
        'scene.render.image_settings.file_format = "PNG"',
        'scene.render.filepath = ' + JSON.stringify(join(directory, 'frame-')),
        'bpy.ops.render.render(animation=True, scene=scene.name)',
      ].join('\n');
      execFileSync(blender, ['--background', '--factory-startup', '--disable-autoexec', '--threads', '2',
        '--python-exit-code', '1', '--python', helper, '--python-expr', render, '--', document], {
        cwd: directory, env: { ...process.env, BLENDER_USER_CONFIG: join(root, 'config') }, stdio: 'pipe',
      });
      levels.push([...execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-start_number', '0',
        '-i', join(directory, 'frame-%04d.png'), '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'])]);
    }
    assert.equal(new Set(levels[0]).size, 4, 'four distinct native frames in the nonzero cut');
    assert.deepEqual(levels[1], levels[0].flatMap((level) => [level, level]));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the copied Blender OTIO package keeps the trimmed physical CFR frames at 25 and 24000/1001', {
  skip: process.platform !== 'darwin' || !ffmpeg || !blender,
  timeout: 120_000,
}, async () => {
  const { confirmBlenderMovieClocks } = await import('./otio-blender.mjs');
  const root = await mkdtemp(join(tmpdir(), 'openfilm-blender-source-clock-'));
  try {
    const movie = join(root, 'coded.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=96x64:r=30',
      '-vf', "geq=lum='32+180*mod(floor(N/pow(2,floor(X/16))),2)':cb=128:cr=128",
      '-frames:v', '60', '-threads', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', movie]);
    const source = { ...picture, id: 'coded', src: 'coded.mov', path: movie, at: 0, end: 1, from: 0.2, speed: 1,
      facts: { w: 96, h: 64, duration: 2, fps: 30, hasVideo: true, hasAudio: false } };
    const helper = fileURLToPath(new URL('./otio-blender.py', import.meta.url));
    for (const fps of [25, 23.976]) {
      const folder = join(root, String(fps));
      await mkdir(join(folder, 'media'), { recursive: true });
      const plan = planNleTimeline({ stage: { w: 96, h: 64 }, duration: 1, pictures: [source], sounds: [] },
        { title: 'Coded', fps, audio: 'clips', audioTracks: 'source', media: 'copy', footage: 'source', mediaDir: join(folder, 'media') });
      await writeFile(plan.files[0].path, await readFile(movie));
      const doc = otioDocument(plan, { mediaBase: folder });
      await confirmBlenderMovieClocks(doc, folder, new AbortController().signal);
      const ref = doc.tracks.children[0].children[0].media_references.MAIN;
      assert.equal(ref.metadata.openfilm?.constant_30_fps?.frames, 60, 'copied 30 fps file has verified packet timestamps');
      const file = join(folder, 'coded.otio');
      await writeFile(file, JSON.stringify(doc));
      const render = ['import bpy', 'scene = bpy.context.scene', 'scene.render.image_settings.file_format = "PNG"',
        'scene.render.filepath = ' + JSON.stringify(join(folder, 'mark-')),
        'bpy.ops.render.render(animation=True, scene=scene.name)'].join('\n');
      execFileSync(blender, ['--background', '--factory-startup', '--disable-autoexec', '--threads', '2',
        '--python-exit-code', '1', '--python', helper, '--python-expr', render, '--', file], {
        cwd: folder, env: { ...process.env, BLENDER_USER_CONFIG: join(root, 'config') }, stdio: 'pipe',
      });
      const bytes = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-start_number', '0', '-i', join(folder, 'mark-%04d.png'),
        '-vf', 'scale=6:1:flags=area', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
      const values = [];
      for (let i = 0; i < bytes.length; i += 6) {
        values.push([...bytes.subarray(i, i + 6)].reduce((word, gray, bit) => word + ((gray >= 125 ? 1 : 0) << bit), 0));
      }
      const rate = fps === 25 ? 25 : 24_000 / 1_001;
      assert.deepEqual(values, Array.from({ length: Math.round(rate) }, (_, index) => 6 + Math.floor(30 * index / rate)));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
